const DRIVE_FOLDER_NAME = "Space Tab";
const DRIVE_FILE_NAME = "space-tab.json";
const FINANCE_FILE_NAME = "finance.json";
const BODY_METRICS_FILE_NAME = "body-metrics.json";
const BACKUP_FOLDER_NAME = "backups";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

function buildMultipartBody(metadata, jsonData) {
  const boundary = `space-tab-${Date.now()}`;
  const delimiter = `--${boundary}`;
  const closeDelimiter = `--${boundary}--`;
  const body =
    `${delimiter}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${JSON.stringify(metadata)}\r\n` +
    `${delimiter}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${JSON.stringify(jsonData, null, 2)}\r\n` +
    `${closeDelimiter}`;

  return {
    body,
    contentType: `multipart/related; boundary=${boundary}`
  };
}

async function requestDrive(token, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    }
  });

  if (response.status === 401) {
    const error = new Error("AUTH_EXPIRED");
    error.code = "AUTH_EXPIRED";
    throw error;
  }

  if (!response.ok) {
    const message = await response.text();
    const error = new Error(message || `Drive request failed: ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return response;
}

// Если файлов или папок с одним именем несколько, все устройства берут самый старый
async function listFiles(token, query, orderBy = "createdTime") {
  const params = new URLSearchParams({
    q: `${query} and trashed=false`,
    orderBy,
    pageSize: "100",
    fields: "files(id,name,createdTime,headRevisionId)"
  });
  const response = await requestDrive(token, `${FILES_URL}?${params}`);
  return (await response.json()).files || [];
}

async function ensureFolder(token, name = DRIVE_FOLDER_NAME, parentId = "") {
  const mimeType = "application/vnd.google-apps.folder";
  const parentQuery = parentId ? ` and '${parentId}' in parents` : "";
  const [existing] = await listFiles(token, `name='${name}' and mimeType='${mimeType}'${parentQuery}`);
  if (existing) return existing.id;

  const response = await requestDrive(token, `${FILES_URL}?fields=id`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, mimeType, ...(parentId && { parents: [parentId] }) })
  });
  return (await response.json()).id;
}

async function findNamedFile(token, folderId, fileName) {
  return (await listFiles(token, `name='${fileName}' and '${folderId}' in parents`))[0] || null;
}

async function uploadJson(token, url, method, metadata, content) {
  const multipart = buildMultipartBody({ mimeType: "application/json", ...metadata }, content);
  const response = await requestDrive(token, `${url}?uploadType=multipart&fields=id,headRevisionId`, {
    method,
    headers: { "Content-Type": multipart.contentType },
    body: multipart.body
  });
  return response.json();
}

export async function readJsonFile(token, fileId) {
  const response = await requestDrive(token, `${FILES_URL}/${fileId}?alt=media`, { cache: "no-store" });
  return response.json();
}

export async function getFileInfo(token, fileId) {
  try {
    const response = await requestDrive(token, `${FILES_URL}/${fileId}?fields=id,headRevisionId,trashed`, { cache: "no-store" });
    const file = await response.json();
    return file.trashed ? null : file;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function findSyncFile(token) {
  return findNamedFile(token, await ensureFolder(token), DRIVE_FILE_NAME);
}

export async function createSyncFile(token, content) {
  return uploadJson(token, UPLOAD_URL, "POST", { name: DRIVE_FILE_NAME, parents: [await ensureFolder(token)] }, content);
}

export function updateSyncFile(token, fileId, content) {
  return uploadJson(token, `${UPLOAD_URL}/${fileId}`, "PATCH", {}, content);
}

export async function readLegacyData(token) {
  const folderId = await ensureFolder(token);
  const data = {};
  for (const [section, fileName] of [["finance", FINANCE_FILE_NAME], ["bodyMetrics", BODY_METRICS_FILE_NAME]]) {
    const file = await findNamedFile(token, folderId, fileName);
    if (file) data[section] = (await readJsonFile(token, file.id)).data;
  }
  return data;
}

async function ensureBackupFolder(token) {
  return ensureFolder(token, BACKUP_FOLDER_NAME, await ensureFolder(token));
}

export async function listBackupFiles(token) {
  return listFiles(token, `'${await ensureBackupFolder(token)}' in parents`, "createdTime desc");
}

export async function createBackupFile(token, name, content) {
  return uploadJson(token, UPLOAD_URL, "POST", { name, parents: [await ensureBackupFolder(token)] }, content);
}

export function trashFile(token, fileId) {
  return requestDrive(token, `${FILES_URL}/${fileId}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trashed: true })
  });
}

export async function loadTonixFileFromDrive(token) {
  // Tonix сам берёт самый старый файл, если их несколько
  const params = new URLSearchParams({
    q: "name='tonix.json' and mimeType='application/json' and 'me' in owners and trashed=false",
    orderBy: "createdTime",
    pageSize: "1",
    fields: "files(id)"
  });
  const searchRes = await requestDrive(token, `https://www.googleapis.com/drive/v3/files?${params}`);
  const fileId = (await searchRes.json()).files?.[0]?.id;
  if (!fileId) return null;

  const fileRes = await requestDrive(
    token,
    `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`,
    { cache: "no-store" }
  );
  return fileRes.json();
}

async function loadNamedDataFromDrive(token, fileName) {
  const folderId = await ensureFolder(token);
  const existingFile = await findNamedFile(token, folderId, fileName);
  if (!existingFile?.id) {
    return {
      data: null,
      file: null,
      folderId
    };
  }

  const fileRes = await requestDrive(
    token,
    `https://www.googleapis.com/drive/v3/files/${existingFile.id}?alt=media`
  );
  const fileData = await fileRes.json();

  return {
    data: fileData?.data || null,
    file: {
      id: existingFile.id,
      name: existingFile.name,
      webViewLink: existingFile.webViewLink || null
    },
    folderId
  };
}
