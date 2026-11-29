// services/driveSync.js
// PURPOSE: Mirror GridFS document binaries to Google Drive ("Synced Storage").
//
// MongoDB GridFS stays the primary store: the AI summary pipeline reads and
// writes there. Drive is a best-effort mirror so officers can browse, preview,
// and back up the archive in Google Drive. A Drive failure never fails an upload.
//
// Two auth modes, read at runtime from env vars (names only, never hardcoded):
//
//  A) OAuth refresh token (use when org policy blocks service-account keys)
//       GOOGLE_DRIVE_OAUTH_CLIENT_ID
//       GOOGLE_DRIVE_OAUTH_CLIENT_SECRET
//       GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN   (from scripts/drive-oauth-token.js)
//     Scope is drive.file: the app only sees files/folders it created.
//     If GOOGLE_DRIVE_FOLDER_ID is unset, an "SSG Document Archive" folder is
//     created once in that account's Drive and reused.
//
//  B) Service account (only if your org allows key creation)
//       GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON or GOOGLE_DRIVE_KEY_FILE
//       GOOGLE_DRIVE_FOLDER_ID            (Shared Drive folder, required)

const { Readable } = require('stream');
const path = require('path');
const fs = require('fs');

const DEFAULT_FOLDER_NAME = process.env.GOOGLE_DRIVE_FOLDER_NAME || 'SSG Document Archive';
const SUBFOLDER_NAME = process.env.GOOGLE_DRIVE_SUBFOLDER_NAME || 'Documents';
const RECEIPTS_SUBFOLDER_NAME = process.env.GOOGLE_DRIVE_RECEIPTS_SUBFOLDER_NAME || 'Receipts';

let driveClient = null;
let resolvedFolderId = null;
let resolvedDocumentsSubfolderId = null;
const resolvedSubfoldersByName = new Map();

/**
 * Sanitizes a folder or file name for safe interpolation in Drive v3 query strings.
 * Strips quotes, backslashes, and control characters to prevent query injection.
 */
function sanitizeDriveQueryName(name) {
  if (!name || typeof name !== 'string') return '';
  return name.replace(/['"\\]/g, '').replace(/[\r\n\t]/g, ' ').trim();
}

function resolveKeyFilePath(filePath) {
  if (!filePath) return null;
  // If already absolute and exists
  if (path.isAbsolute(filePath) && fs.existsSync(filePath)) {
    return filePath;
  }

  // Windows path starting with a leading slash/backslash like '\importantfiles\...'
  // needs to be stripped so it doesn't resolve to C:\importantfiles
  const cleaned = filePath.replace(/^[/\\]+/, '');

  // 1. Check relative to project root
  const fromProjectRoot = path.resolve(__dirname, '..', '..', cleaned);
  if (fs.existsSync(fromProjectRoot)) return fromProjectRoot;

  // 2. Check relative to backend directory
  const fromBackendDir = path.resolve(__dirname, '..', cleaned);
  if (fs.existsSync(fromBackendDir)) return fromBackendDir;

  // 3. Check relative to process.cwd()
  const fromCwd = path.resolve(process.cwd(), cleaned);
  if (fs.existsSync(fromCwd)) return fromCwd;

  return filePath;
}

function authMode() {
  if (
    process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID &&
    process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET &&
    process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN
  ) {
    return 'oauth';
  }
  if (
    (process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || process.env.GOOGLE_DRIVE_KEY_FILE) &&
    process.env.GOOGLE_DRIVE_FOLDER_ID
  ) {
    return 'service_account';
  }
  return null;
}

function isEnabled() {
  return authMode() !== null;
}

function getDrive() {
  if (driveClient) return driveClient;
  const mode = authMode();
  if (!mode) throw new Error('Google Drive sync is not configured');

  const { google } = require('googleapis');
  let auth;
  if (mode === 'oauth') {
    auth = new google.auth.OAuth2(
      process.env.GOOGLE_DRIVE_OAUTH_CLIENT_ID,
      process.env.GOOGLE_DRIVE_OAUTH_CLIENT_SECRET
    );
    auth.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN });
  } else {
    const opts = { scopes: ['https://www.googleapis.com/auth/drive'] };
    if (process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON) {
      opts.credentials = JSON.parse(process.env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON);
    } else {
      opts.keyFile = resolveKeyFilePath(process.env.GOOGLE_DRIVE_KEY_FILE);
    }
    auth = new google.auth.GoogleAuth(opts);
  }

  driveClient = google.drive({ version: 'v3', auth });
  return driveClient;
}

/**
 * Extract a bare Google Drive folder ID if a full Drive URL, query string, or quotes were pasted into env.
 */
function normalizeDriveFolderId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/folders\/([A-Za-z0-9_-]+)/i);
  if (urlMatch?.[1]) return urlMatch[1];
  const idParamMatch = trimmed.match(/[?&]id=([A-Za-z0-9_-]+)/i);
  if (idParamMatch?.[1]) return idParamMatch[1];
  // Strip stray query params if user pasted "<id>?usp=sharing"
  return trimmed.split(/[?#]/)[0].trim() || null;
}

/** Configured parent folder id, or find/create the app-owned archive folder. */
async function getRootFolderId() {
  const configuredId = normalizeDriveFolderId(process.env.GOOGLE_DRIVE_FOLDER_ID);
  if (configuredId) return configuredId;
  if (resolvedFolderId) return resolvedFolderId;

  const drive = getDrive();
  const safeName = sanitizeDriveQueryName(DEFAULT_FOLDER_NAME);
  const { data } = await drive.files.list({
    q: `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and trashed=false`,
    fields: 'files(id)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });
  if (data.files?.length) {
    resolvedFolderId = data.files[0].id;
  } else {
    const created = await drive.files.create({
      requestBody: { name: DEFAULT_FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' },
      fields: 'id',
      supportsAllDrives: true,
    });
    resolvedFolderId = created.data.id;
    console.log(`[DriveSync] Created root folder "${DEFAULT_FOLDER_NAME}" (${resolvedFolderId})`);
  }
  return resolvedFolderId;
}

/**
 * Gets or creates a named subfolder (e.g., 'Documents' or 'Receipts') inside the root Drive folder.
 */
async function getNamedSubfolderId(targetName = SUBFOLDER_NAME) {
  const cleanTarget = sanitizeDriveQueryName(targetName) || SUBFOLDER_NAME;
  const cacheKey = cleanTarget.toLowerCase();
  if (cacheKey === SUBFOLDER_NAME.toLowerCase() && resolvedDocumentsSubfolderId) {
    return resolvedDocumentsSubfolderId;
  }
  if (resolvedSubfoldersByName.has(cacheKey)) {
    return resolvedSubfoldersByName.get(cacheKey);
  }

  const drive = getDrive();
  let parentId = await getRootFolderId();

  try {
    const parentMeta = await drive.files.get({
      fileId: parentId,
      fields: 'id, name, mimeType, parents',
      supportsAllDrives: true,
    });
    const parentNameLower = (parentMeta.data?.name || '').toLowerCase();
    if (parentNameLower === cacheKey) {
      resolvedSubfoldersByName.set(cacheKey, parentId);
      if (cacheKey === SUBFOLDER_NAME.toLowerCase()) resolvedDocumentsSubfolderId = parentId;
      return parentId;
    }
    // If GOOGLE_DRIVE_FOLDER_ID points directly to 'Documents' and we want 'Receipts',
    // try placing 'Receipts' inside the same parent directory if accessible, else inside parentId.
    if (
      parentNameLower === SUBFOLDER_NAME.toLowerCase() &&
      cacheKey !== SUBFOLDER_NAME.toLowerCase() &&
      Array.isArray(parentMeta.data?.parents) &&
      parentMeta.data.parents.length > 0
    ) {
      parentId = parentMeta.data.parents[0];
    }
  } catch (_) {}

  const { data } = await drive.files.list({
    q: `mimeType='application/vnd.google-apps.folder' and name='${cleanTarget}' and '${parentId}' in parents and trashed=false`,
    fields: 'files(id, name)',
    pageSize: 1,
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  if (data.files && data.files.length > 0) {
    const foundId = data.files[0].id;
    resolvedSubfoldersByName.set(cacheKey, foundId);
    if (cacheKey === SUBFOLDER_NAME.toLowerCase()) resolvedDocumentsSubfolderId = foundId;
    return foundId;
  }

  const created = await drive.files.create({
    requestBody: {
      name: cleanTarget,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    },
    fields: 'id, name',
    supportsAllDrives: true,
  });

  const createdId = created.data.id;
  resolvedSubfoldersByName.set(cacheKey, createdId);
  if (cacheKey === SUBFOLDER_NAME.toLowerCase()) resolvedDocumentsSubfolderId = createdId;
  console.log(`[DriveSync] Created subfolder "${cleanTarget}" (${createdId}) inside folder (${parentId})`);
  return createdId;
}

/**
 * Gets or creates the dedicated 'Documents' subfolder inside the root Drive folder.
 */
async function getDocumentsSubfolderId() {
  return getNamedSubfolderId(SUBFOLDER_NAME);
}

/**
 * Gets or creates the dedicated 'Receipts' subfolder inside the Google Drive archive.
 */
async function getReceiptsSubfolderId() {
  return getNamedSubfolderId(RECEIPTS_SUBFOLDER_NAME);
}

/**
 * Upload a copy of a file to the Documents (or Receipts) subfolder in Google Drive.
 * @returns {Promise<{driveFileId: string, webViewLink: string|null, folderName: string}>}
 */
async function mirrorUpload(buffer, filename, mimeType, appProperties = {}) {
  const drive = getDrive();
  const isReceipt =
    String(appProperties?.folder || '').toLowerCase() === 'receipts' ||
    String(appProperties?.documentType || '').toLowerCase() === 'receipt';
  const folderName = isReceipt ? RECEIPTS_SUBFOLDER_NAME : SUBFOLDER_NAME;
  const targetFolderId = isReceipt
    ? await getReceiptsSubfolderId()
    : await getDocumentsSubfolderId();
  const { data } = await drive.files.create({
    requestBody: {
      name: filename,
      parents: [targetFolderId],
      // appProperties values must be strings; used to trace back to GridFS.
      appProperties: Object.fromEntries(
        Object.entries(appProperties)
          .filter(([, v]) => v !== undefined && v !== null)
          .map(([k, v]) => [k, String(v)])
      ),
    },
    media: { mimeType: mimeType || 'application/octet-stream', body: Readable.from(buffer) },
    fields: 'id, webViewLink',
    supportsAllDrives: true,
  });
  return { driveFileId: data.id, webViewLink: data.webViewLink || null, folderName };
}

/** Remove a mirrored file. Missing files are treated as already deleted. */
async function deleteMirror(driveFileId) {
  if (!driveFileId) return;
  try {
    await getDrive().files.delete({ fileId: driveFileId, supportsAllDrives: true });
  } catch (err) {
    if (err?.code === 404) return;
    throw err;
  }
}

/**
 * Build canonical Google Drive folder URL from a folder ID.
 */
function buildFolderUrl(folderId) {
  if (!folderId || typeof folderId !== 'string') return null;
  const trimmed = folderId.trim();
  if (!trimmed) return null;
  return `https://drive.google.com/drive/folders/${encodeURIComponent(trimmed)}`;
}

/**
 * Resolve Google Drive folder links for the Documents and/or Receipts subfolders.
 * Never throws; returns enabled:false when Drive mirroring is not configured.
 * @param {'all'|'documents'|'receipts'} [scope='all']
 */
async function getFolderLinks(scope = 'all') {
  if (!isEnabled()) {
    return { enabled: false, documentsFolder: null, receiptsFolder: null };
  }

  const normalized = String(scope || 'all').toLowerCase();
  const wantDocs = normalized === 'all' || normalized === 'documents';
  const wantReceipts = normalized === 'all' || normalized === 'receipts';

  let documentsFolder = null;
  let receiptsFolder = null;

  if (wantDocs) {
    try {
      const id = await getDocumentsSubfolderId();
      if (id) {
        documentsFolder = { id, name: SUBFOLDER_NAME, url: buildFolderUrl(id) };
      }
    } catch (err) {
      console.warn('[DriveSync] getFolderLinks(documents) failed:', err.message);
    }
  }

  if (wantReceipts) {
    try {
      const id = await getReceiptsSubfolderId();
      if (id) {
        receiptsFolder = { id, name: RECEIPTS_SUBFOLDER_NAME, url: buildFolderUrl(id) };
      }
    } catch (err) {
      console.warn('[DriveSync] getFolderLinks(receipts) failed:', err.message);
    }
  }

  return { enabled: true, documentsFolder, receiptsFolder };
}

/**
 * Secret-safe Google Drive error classifier for Render / production debugging.
 * Maps raw Google API / OAuth / Service Account errors to an actionable fix hint.
 */
function classifyDriveError(err) {
  const code = err?.code || err?.status || err?.response?.status || null;
  const apiError = err?.response?.data?.error;
  const apiErrorDesc = err?.response?.data?.error_description || '';
  const apiReason =
    err?.errors?.[0]?.reason ||
    err?.response?.data?.error?.errors?.[0]?.reason ||
    (typeof apiError === 'string' ? apiError : apiError?.message) ||
    '';
  const rawMessage = [err?.message, apiReason, apiErrorDesc].filter(Boolean).join(' | ');
  const lower = rawMessage.toLowerCase();

  let hint = 'Verify Google Drive env vars on Render and ensure Google Drive API is enabled in Google Cloud Console.';
  if (lower.includes('invalid_grant') || lower.includes('token has been expired or revoked')) {
    hint =
      'OAuth refresh token expired or was revoked (Google Cloud apps in "Testing" expire refresh tokens after 7 days). Re-run scripts/drive-oauth-token.js, publish OAuth consent screen to Production, and update GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN on Render.';
  } else if (lower.includes('invalid_client') || lower.includes('unauthorized_client')) {
    hint =
      'OAuth Client ID / Client Secret mismatch. Verify GOOGLE_DRIVE_OAUTH_CLIENT_ID and GOOGLE_DRIVE_OAUTH_CLIENT_SECRET on Render match the credentials used to generate the refresh token.';
  } else if (lower.includes('storagequotaexceeded')) {
    hint =
      'Service Accounts have 0 GB personal My Drive quota. Use a Google Shared Drive folder or switch Render to Option A (GOOGLE_DRIVE_OAUTH_CLIENT_ID + SECRET + REFRESH_TOKEN).';
  } else if (code === 404 || lower.includes('file not found') || lower.includes('notfound')) {
    hint =
      'GOOGLE_DRIVE_FOLDER_ID returned 404. In OAuth (drive.file) mode, Google Drive ONLY lets this app see folders it created itself (manually-created Drive folders return 404 even if you own them). Fix: (1) remove GOOGLE_DRIVE_FOLDER_ID on Render so it auto-finds the app-created "SSG Document Archive" folder, OR (2) copy the exact app-created folder ID from your working local backend/.env (bare ID, no extra URL/spaces), OR (3) verify Render uses the exact same OAuth Client ID + Refresh Token as localhost.';
  } else if (
    code === 403 ||
    lower.includes('insufficientpermissions') ||
    lower.includes('accessnotconfigured') ||
    lower.includes('forbidden')
  ) {
    hint =
      'Google Drive API permission denied or API disabled. Enable "Google Drive API" in Google Cloud Console and grant Editor access on GOOGLE_DRIVE_FOLDER_ID.';
  } else if (code === 'ENOENT' || lower.includes('enoent') || lower.includes('no such file')) {
    hint =
      'GOOGLE_DRIVE_KEY_FILE path does not exist on Render (gitignored local files are not deployed). Replace it with GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON or Option A (OAuth).';
  } else if (lower.includes('unexpected token') || lower.includes('json')) {
    hint =
      'GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON could not be parsed as JSON. Paste the complete service-account JSON as a single valid JSON string in Render.';
  }

  return {
    code,
    reason: apiReason || err?.message || 'Unknown Google Drive error',
    hint,
  };
}

/**
 * Secret-safe summary of Google Drive env var presence (NEVER returns secret values).
 */
function getDebugConfigSummary(env = process.env) {
  const has = (k) => typeof env[k] === 'string' && env[k].trim().length > 0;
  const hasOAuthClientId = has('GOOGLE_DRIVE_OAUTH_CLIENT_ID');
  const hasOAuthClientSecret = has('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET');
  const hasOAuthRefreshToken = has('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN');
  const hasServiceAccountJson = has('GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON');
  const hasKeyFile = has('GOOGLE_DRIVE_KEY_FILE');
  const hasFolderId = has('GOOGLE_DRIVE_FOLDER_ID');

  const oauthComplete = hasOAuthClientId && hasOAuthClientSecret && hasOAuthRefreshToken;
  const oauthPartial = !oauthComplete && (hasOAuthClientId || hasOAuthClientSecret || hasOAuthRefreshToken);

  let serviceAccountJsonValid = null;
  if (hasServiceAccountJson) {
    try {
      const parsed = JSON.parse(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON);
      serviceAccountJsonValid = Boolean(parsed && parsed.client_email && parsed.private_key);
    } catch {
      serviceAccountJsonValid = false;
    }
  }

  let keyFileExists = null;
  if (hasKeyFile) {
    const resolved = resolveKeyFilePath(env.GOOGLE_DRIVE_KEY_FILE);
    keyFileExists = Boolean(resolved && fs.existsSync(resolved));
  }

  const serviceAccountComplete = (hasServiceAccountJson || hasKeyFile) && hasFolderId;
  const mode = oauthComplete ? 'oauth' : serviceAccountComplete ? 'service_account' : 'disabled';

  const missingVars = [];
  const warnings = [];

  if (oauthPartial) {
    if (!hasOAuthClientId) missingVars.push('GOOGLE_DRIVE_OAUTH_CLIENT_ID');
    if (!hasOAuthClientSecret) missingVars.push('GOOGLE_DRIVE_OAUTH_CLIENT_SECRET');
    if (!hasOAuthRefreshToken) missingVars.push('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN');
    warnings.push(
      `Partial OAuth config detected — add missing Render env var(s): ${missingVars.join(', ')}`
    );
  }
  if ((hasServiceAccountJson || hasKeyFile) && !hasFolderId) {
    missingVars.push('GOOGLE_DRIVE_FOLDER_ID');
    warnings.push('GOOGLE_DRIVE_FOLDER_ID is REQUIRED when using Service Account authentication.');
  }
  if (hasServiceAccountJson && serviceAccountJsonValid === false) {
    warnings.push(
      'GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON is invalid JSON or missing client_email/private_key.'
    );
  }
  if (hasKeyFile && keyFileExists === false) {
    warnings.push(
      'GOOGLE_DRIVE_KEY_FILE points to a file that does NOT exist on this server. On Render, use GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON or Option A (OAuth).'
    );
  }
  if (mode === 'oauth' && !hasFolderId) {
    warnings.push(
      'GOOGLE_DRIVE_FOLDER_ID is not set — set it on Render to pin your single shared Drive folder instead of auto-creating a new folder.'
    );
  }
  if (mode === 'disabled' && missingVars.length === 0) {
    missingVars.push(
      'GOOGLE_DRIVE_OAUTH_CLIENT_ID',
      'GOOGLE_DRIVE_OAUTH_CLIENT_SECRET',
      'GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN',
      'GOOGLE_DRIVE_FOLDER_ID'
    );
  }

  return {
    enabled: mode !== 'disabled',
    mode,
    oauth: {
      complete: oauthComplete,
      partial: oauthPartial,
      GOOGLE_DRIVE_OAUTH_CLIENT_ID: hasOAuthClientId,
      GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: hasOAuthClientSecret,
      GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: hasOAuthRefreshToken,
    },
    serviceAccount: {
      complete: serviceAccountComplete,
      GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: hasServiceAccountJson,
      serviceAccountJsonValid,
      GOOGLE_DRIVE_KEY_FILE: hasKeyFile,
      keyFileExists,
    },
    folder: {
      GOOGLE_DRIVE_FOLDER_ID: hasFolderId,
      subfolderName: env.GOOGLE_DRIVE_SUBFOLDER_NAME || 'Documents',
      receiptsSubfolderName: env.GOOGLE_DRIVE_RECEIPTS_SUBFOLDER_NAME || 'Receipts',
    },
    missingVars,
    warnings,
  };
}

/**
 * Live non-destructive Google Drive connectivity probe for startup debugging.
 * Never logs or returns secret values.
 */
async function diagnoseConnection() {
  const mode = authMode();
  if (!mode) {
    const cfg = getDebugConfigSummary();
    return {
      ok: false,
      status: 'disabled',
      mode: 'disabled',
      error: 'Google Drive Sync is disabled (missing credentials in Render environment)',
      hint: cfg.warnings[0] || `Set ${cfg.missingVars.join(', ')} in Render Environment Variables.`,
      missingVars: cfg.missingVars,
    };
  }

  try {
    const drive = getDrive();
    const rootId = await getRootFolderId();
    const rootMeta = await drive.files.get({
      fileId: rootId,
      fields: 'id, name, mimeType',
      supportsAllDrives: true,
    });
    const docsSubfolderId = await getDocumentsSubfolderId();
    return {
      ok: true,
      status: 'connected',
      mode,
      rootFolderName: rootMeta?.data?.name || DEFAULT_FOLDER_NAME,
      documentsSubfolderResolved: Boolean(docsSubfolderId),
      error: null,
      hint: null,
    };
  } catch (err) {
    const classified = classifyDriveError(err);
    return {
      ok: false,
      status: 'error',
      mode,
      code: classified.code,
      error: classified.reason,
      hint: classified.hint,
    };
  }
}

module.exports = {
  isEnabled,
  authMode,
  mirrorUpload,
  deleteMirror,
  resolveKeyFilePath,
  sanitizeDriveQueryName,
  getDocumentsSubfolderId,
  getReceiptsSubfolderId,
  getNamedSubfolderId,
  buildFolderUrl,
  getFolderLinks,
  normalizeDriveFolderId,
  classifyDriveError,
  getDebugConfigSummary,
  diagnoseConnection,
};
