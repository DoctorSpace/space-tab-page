import { BODY_METRICS_KEY } from "./body-metrics.js";
import { FINANCE_KEY } from "./finance.js";
import { clearCachedGoogleAuthToken, getGoogleAuthToken } from "./google-auth.js";
import {
  createBackupFile,
  createSyncFile,
  findSyncFile,
  getFileInfo,
  listBackupFiles,
  readJsonFile,
  readLegacyData,
  trashFile,
  updateSyncFile
} from "./google-drive-data.js";
import { HABITS_KEY } from "./habits.js";
import { ensureLinkIds, LINKS_STORAGE_KEY } from "./links-data.js";
import { findBase, isSame, mergeState } from "./sync-merge.js";
import { TASK_STATUS_STORAGE_KEY } from "./task-status-data.js";

export const SECTION_KEYS = {
  links: LINKS_STORAGE_KEY,
  habits: HABITS_KEY,
  notes: "notes_data",
  noteGroups: "notes_groups_v1",
  noteGroupOrder: "notes_group_order_v1",
  taskBoard: TASK_STATUS_STORAGE_KEY,
  finance: FINANCE_KEY,
  bodyMetrics: BODY_METRICS_KEY
};
const META_KEY = "space_tab_sync_v1";
const BACKUP_DAY_KEY = "space_tab_backup_day";
const LOCK_NAME = "space-tab-sync";
const FILE_VERSION = 2;
const HISTORY_LIMIT = 500;
const DAILY_BACKUPS = 7;
const EXTRA_BACKUPS = 3;
const SAVE_DELAY = 2500;
const RETRY_DELAY = 15000;
const POLL_DELAY = 5 * 60 * 1000;

let hooks = null;
let enabled = false;
let timer = null;
let declined = false;

function readKey(key) {
  const raw = localStorage.getItem(key);
  return raw === null ? null : JSON.parse(raw);
}

function normalize(data) {
  if (data.links) ensureLinkIds(data.links);
  return data;
}

function collectLocal() {
  const data = {};
  Object.entries(SECTION_KEYS).forEach(([section, key]) => {
    const value = readKey(key);
    if (value !== null) data[section] = value;
  });
  return normalize(data);
}

function writeLocal(data) {
  Object.entries(SECTION_KEYS).forEach(([section, key]) => {
    if (data[section] != null) localStorage.setItem(key, JSON.stringify(data[section]));
  });
  hooks.onApplied();
}

function saveMeta(meta) {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // Место в браузере кончилось: без parent хуже чинятся редкие гонки, но синхронизация работает
    localStorage.setItem(META_KEY, JSON.stringify({ ...meta, parent: undefined }));
  }
}

async function withToken(request) {
  const token = await getGoogleAuthToken(false);
  try {
    return await request(token);
  } catch (error) {
    if (error?.code !== "AUTH_EXPIRED") throw error;
    await clearCachedGoogleAuthToken(token);
    return request(await getGoogleAuthToken(false));
  }
}

function parseFile(content) {
  if (!content?.data || typeof content.data !== "object") throw new Error("Файл Space Tab на Диске повреждён");
  if (content.version > FILE_VERSION) throw new Error("Файл на Диске создан новой версией расширения, обновите его");
  return {
    rev: content.rev,
    history: Array.isArray(content.history) ? content.history : [],
    data: normalize(content.data)
  };
}

async function fetchRemote(token, meta) {
  const file = (meta?.fileId && await getFileInfo(token, meta.fileId)) || await findSyncFile(token);
  if (!file) return null;
  const info = { fileId: file.id, head: file.headRevisionId };
  if (meta?.rev && meta.head === info.head) {
    return { ...info, rev: meta.rev, history: meta.history, data: meta.data };
  }

  const remote = parseFile(await readJsonFile(token, file.id));
  // Прошлые версии хранили финансы и измерения в отдельных файлах
  if (!remote.rev) remote.data = { ...await readLegacyData(token), ...remote.data };
  return { ...info, ...remote };
}

function getDay() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
}

function saveBackup(token, name, data) {
  return createBackupFile(token, `${name}.json`, { version: FILE_VERSION, updatedAt: new Date().toISOString(), data });
}

function saveExtraBackup(token, reason, data) {
  return saveBackup(token, `${getDay()} ${new Date().toTimeString().slice(0, 8).replaceAll(":", "-")} ${reason}`, data);
}

async function saveDailyBackup(token, data) {
  const today = getDay();
  if (localStorage.getItem(BACKUP_DAY_KEY) === today) return;

  let files = await listBackupFiles(token);
  if (!files.some(({ name }) => name === `${today}.json`)) {
    await saveBackup(token, today, data);
    files = await listBackupFiles(token);
  }
  const isDaily = ({ name }) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name);
  const old = [
    ...files.filter(isDaily).slice(DAILY_BACKUPS),
    ...files.filter((file) => !isDaily(file)).slice(EXTRA_BACKUPS)
  ];
  await Promise.all(old.map(({ id }) => trashFile(token, id)));
  localStorage.setItem(BACKUP_DAY_KEY, today);
}

async function syncOnce(token, prefer) {
  const meta = readKey(META_KEY);
  const remote = await fetchRemote(token, meta);
  const local = collectLocal();
  const { base, keep } = remote ? findBase(meta, remote) : {};
  const mergeWith = (side) => mergeState(base, local, remote.data, { prefer: side, keep });
  const merged = remote ? mergeWith(prefer || "local") : local;

  if (remote && !base && !prefer && !isSame(merged, mergeWith("remote"))) return "choice";
  if (!isSame(merged, local) && hooks.isBusy()) return "busy";

  if (remote && !base && Object.keys(local).length && !isSame(merged, local)) {
    await saveExtraBackup(token, "before-sync", local);
  }

  let saved = remote;
  if (!remote?.rev || !isSame(merged, remote.data)) {
    if (remote) {
      await saveDailyBackup(token, remote.data);
      if ((await getFileInfo(token, remote.fileId))?.headRevisionId !== remote.head) return "changed";
    }
    const content = {
      version: FILE_VERSION,
      rev: crypto.randomUUID().slice(0, 8),
      history: [...(remote?.history || []), remote?.rev].filter(Boolean).slice(-HISTORY_LIMIT),
      updatedAt: new Date().toISOString(),
      data: merged
    };
    const file = remote
      ? await updateSyncFile(token, remote.fileId, content)
      : await createSyncFile(token, content);
    // Новый файл могли одновременно создать два устройства: следующий поиск выберет самый старый
    saved = { fileId: remote ? file.id : undefined, head: file.headRevisionId, ...content };
  }

  // Пока шёл запрос, данные могли поменяться
  const current = collectLocal();
  const next = mergeState(local, current, merged, { prefer: "local" });
  if (!isSame(next, current)) {
    if (hooks.isBusy()) return "busy";
    writeLocal(next);
  }
  if (saved.rev !== meta?.rev || saved.head !== meta.head || saved.fileId !== meta.fileId) {
    saveMeta({
      rev: saved.rev,
      history: saved.history,
      fileId: saved.fileId,
      head: saved.head,
      data: merged,
      parent: meta?.rev && meta.rev !== saved.rev ? { rev: meta.rev, data: meta.data } : meta?.parent
    });
  }
  return "saved";
}

async function syncUntilStable(token, prefer) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = await syncOnce(token, prefer);
    if (result !== "changed") return result;
  }
  throw new Error("Файл на Диске всё время меняется");
}

// Вкладок может быть много, но синхронизирует одна
function exclusive(request) {
  return navigator.locks.request(LOCK_NAME, () => withToken(request));
}

export async function syncNow({ manual = false } = {}) {
  clearTimeout(timer);
  timer = null;
  hooks.onStatus("syncing");
  try {
    let result = await exclusive((token) => syncUntilStable(token));
    // После отказа сами больше не спрашиваем, только по кнопке
    if (result === "choice" && !document.hidden && (manual || !declined)) {
      declined = true;
      const prefer = await hooks.askPriority();
      if (prefer) {
        declined = false;
        result = await exclusive((token) => syncUntilStable(token, prefer));
      }
    }
    if (result === "busy") scheduleSync(RETRY_DELAY);
    hooks.onStatus(result);
    return result;
  } catch (error) {
    console.error("Drive sync failed", error);
    scheduleSync(RETRY_DELAY * 4);
    hooks.onStatus("error");
    return "error";
  }
}

export function scheduleSync(delay = SAVE_DELAY) {
  if (!enabled) return;
  clearTimeout(timer);
  timer = setTimeout(syncNow, delay);
}

export function setSyncEnabled(value) {
  enabled = value;
  clearTimeout(timer);
  timer = null;
  if (enabled) syncNow();
}

export function initDriveSync(options) {
  hooks = options;
  document.addEventListener("visibilitychange", () => {
    if (enabled && (!document.hidden || timer)) syncNow();
  });
  window.addEventListener("online", () => scheduleSync());
  setInterval(() => {
    if (enabled && !document.hidden && !timer) syncNow();
  }, POLL_DELAY);
}

export function getBackups() {
  return withToken(listBackupFiles);
}

export function restoreBackup(fileId) {
  return exclusive(async (token) => {
    const { data } = parseFile(await readJsonFile(token, fileId));
    // После этого файл на Диске совпадает с браузером, и копия заменит его целиком
    if (await syncUntilStable(token) !== "saved") throw new Error("Сначала нужно закончить синхронизацию");
    await saveExtraBackup(token, "before-restore", collectLocal());
    writeLocal(data);
    if (await syncUntilStable(token) !== "saved") throw new Error("Копия восстановлена только в этом браузере");
    hooks.onStatus("saved");
  });
}
