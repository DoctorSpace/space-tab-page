import { clearCachedGoogleAuthToken, getGoogleAuthToken } from "./google-auth.js";
import { loadTonixFileFromDrive } from "./google-drive-data.js";
import { parseTonixFile } from "./tonix-data.js";

export const TONIX_URL = "https://doctorspace.github.io/tonix/";
const TONIX_KEY = "space_tab_tonix_v1";
// Файл создан другим проектом Google, поэтому drive.file из манифеста его не видит
const TONIX_SCOPES = ["https://www.googleapis.com/auth/drive.readonly"];

let data = loadCache();
let problem = null;
let loading = false;

function loadCache() {
  try {
    const cached = JSON.parse(localStorage.getItem(TONIX_KEY));
    return Array.isArray(cached?.days) && Array.isArray(cached?.habits) ? cached : null;
  } catch {
    return null;
  }
}

function notify() {
  window.dispatchEvent(new CustomEvent("space-tab:tonix-updated"));
}

async function getToken(interactive) {
  try {
    return await getGoogleAuthToken(interactive, TONIX_SCOPES);
  } catch (cause) {
    const error = new Error("TONIX_AUTH", { cause });
    error.code = "TONIX_AUTH";
    throw error;
  }
}

async function requestTonixFile(interactive) {
  const token = await getToken(interactive);
  try {
    return await loadTonixFileFromDrive(token);
  } catch (error) {
    if (error?.code !== "AUTH_EXPIRED") throw error;
    await clearCachedGoogleAuthToken(token);
    return loadTonixFileFromDrive(await getToken(interactive));
  }
}

function describeProblem(error, interactive) {
  if (error?.code === "TONIX_AUTH") {
    return { action: "Подключить", text: interactive ? "Google не дал доступ к файлу Tonix" : "" };
  }
  return { action: "Повторить", text: "Не удалось загрузить данные Tonix" };
}

export function getTonixState() {
  return { data, problem };
}

export async function refreshTonix({ interactive = false } = {}) {
  if (loading) return;
  loading = true;
  const before = JSON.stringify([data, problem]);

  try {
    const file = await requestTonixFile(interactive);
    if (file) {
      data = parseTonixFile(file);
      problem = null;
      localStorage.setItem(TONIX_KEY, JSON.stringify(data));
    } else {
      problem = { action: "Повторить", text: "Файл tonix.json не найден в этом аккаунте Google" };
    }
  } catch (error) {
    if (interactive || error?.code !== "TONIX_AUTH") console.warn("Tonix load failed", error);
    problem = describeProblem(error, interactive);
  } finally {
    loading = false;
  }

  if (interactive || JSON.stringify([data, problem]) !== before) notify();
}

export function clearTonix() {
  localStorage.removeItem(TONIX_KEY);
  data = null;
  problem = describeProblem({ code: "TONIX_AUTH" });
  notify();
}
