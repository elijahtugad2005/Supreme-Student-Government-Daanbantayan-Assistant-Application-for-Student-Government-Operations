/**
 * Verifies backend/utils/startupDiagnostics.js:
 *  - Accurately flags missing required/recommended env vars for deployment
 *  - Accurately reports connected / ready services when configured
 *  - NEVER leaks any secret value, token, password, or private key in console output
 *
 * Run: node scripts/backend-startup-diagnostics-tdd.mjs
 */

import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const {
  collectEnvDiagnostics,
  formatEnvDiagnostics,
  runStartupDiagnostics,
} = require('../backend/utils/startupDiagnostics.js');

let failed = 0;
const results = [];
const check = (label, ok, detail = '') => {
  if (ok) results.push(`ok   ${label}`);
  else {
    failed += 1;
    results.push(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// 1. Empty env scenario (fresh deployment platform before env vars are added)
const emptyDiag = collectEnvDiagnostics({}, { firebaseInitialized: false, serviceAccountFileExists: false });
const emptyText = formatEnvDiagnostics(emptyDiag);
check(
  'Empty env flags MONGODB_URI and Firebase credentials as missingRequired',
  emptyDiag.missingRequired.some((s) => s.includes('MONGODB_URI')) &&
    emptyDiag.missingRequired.some((s) => s.includes('FIREBASE_SERVICE_ACCOUNT')),
  JSON.stringify(emptyDiag.missingRequired)
);
check(
  'Empty env flags ALLOWED_ORIGINS, AI keys, and Telegram vars as missingRecommended',
  emptyDiag.missingRecommended.some((s) => s.includes('ALLOWED_ORIGINS')) &&
    emptyDiag.missingRecommended.some((s) => s.includes('GEMINI_API_KEY')) &&
    emptyDiag.missingRecommended.some((s) => s.includes('TELEGRAM_BOT_TOKEN')),
  JSON.stringify(emptyDiag.missingRecommended)
);
check(
  'Formatted output includes [ACTION REQUIRED] and [RECOMMENDED] deployment checklist',
  emptyText.includes('[ACTION REQUIRED]') && emptyText.includes('[RECOMMENDED]')
);

// 2. Full configured env scenario with realistic dummy secrets — MUST NEVER leak any value
const FAKE_SECRETS = {
  MONGODB_URI: 'mongodb+srv://ssguser:SUPER_SECRET_MONGO_PASS_999@cluster0.test.mongodb.net/ssg',
  FIREBASE_SERVICE_ACCOUNT: '{"project_id":"demo","private_key":"TOP_SECRET_FB_KEY_888"}',
  GEMINI_API_KEY: 'AIzaSyFAKE_GEMINI_SECRET_777',
  OPENROUTER_API_KEY: 'sk-or-v1-FAKE_OPENROUTER_SECRET_666',
  TELEGRAM_BOT_TOKEN: '999999:FAKE_TELEGRAM_BOT_SECRET_555',
  TELEGRAM_FACULTY_CHAT_ID: '-1001112223334',
  TELEGRAM_MAYORS_CHAT_ID: '-1005556667778',
  GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'FAKE_GDRIVE_CLIENT_ID_444',
  GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'FAKE_GDRIVE_CLIENT_SECRET_333',
  GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN: 'FAKE_GDRIVE_REFRESH_222',
  PAGE_ACCESS_TOKEN: 'FAKE_PAGE_TOKEN_111',
  VERIFY_TOKEN: 'FAKE_VERIFY_TOKEN_000',
  ALLOWED_ORIGINS: 'https://shirio.example.com',
  NODE_ENV: 'production',
  PORT: '10000',
};

const logs = [];
const mockLogger = {
  log: (m) => logs.push(String(m)),
  warn: (m) => logs.push(String(m)),
  error: (m) => logs.push(String(m)),
};

let reportedMongoStatus = null;
const liveResult = await runStartupDiagnostics({
  env: FAKE_SECRETS,
  firebaseInitialized: true,
  getDatabase: async () => ({
    admin: () => ({ ping: async () => ({ ok: 1 }) }),
  }),
  logger: mockLogger,
  onMongoStatus: (s) => {
    reportedMongoStatus = s;
  },
});

const combinedOutput = logs.join('\n');

check(
  'Configured env reports zero missingRequired and zero missingRecommended',
  liveResult.diag.missingRequired.length === 0 && liveResult.diag.missingRecommended.length === 0,
  `req=${liveResult.diag.missingRequired.length}, rec=${liveResult.diag.missingRecommended.length}`
);
check(
  'Live MongoDB ping reports CONNECTED and updates mongo status callback',
  liveResult.mongoConnected === true &&
    reportedMongoStatus === 'connected' &&
    combinedOutput.includes('Live MongoDB GridFS ping: CONNECTED')
);
check(
  'Configured output shows READY for AI, Telegram, and ENABLED (oauth) for Drive Sync',
  combinedOutput.includes('AI Engine  : READY') &&
    combinedOutput.includes('Telegram   : READY') &&
    combinedOutput.includes('Drive Sync : ENABLED (oauth)')
);

const secretNeedles = [
  'SUPER_SECRET_MONGO_PASS_999',
  'TOP_SECRET_FB_KEY_888',
  'AIzaSyFAKE_GEMINI_SECRET_777',
  'sk-or-v1-FAKE_OPENROUTER_SECRET_666',
  'FAKE_TELEGRAM_BOT_SECRET_555',
  '-1001112223334',
  '-1005556667778',
  'FAKE_GDRIVE_CLIENT_ID_444',
  'FAKE_GDRIVE_CLIENT_SECRET_333',
  'FAKE_GDRIVE_REFRESH_222',
  'FAKE_PAGE_TOKEN_111',
  'FAKE_VERIFY_TOKEN_000',
];

const leaked = secretNeedles.filter((s) => combinedOutput.includes(s));
check(
  'Console output leaks ZERO secret values, tokens, chat IDs, or passwords',
  leaked.length === 0,
  `LEAKED: ${leaked.join(', ')}`
);

// 3. MongoDB ping failure scenario
let failedMongoStatus = null;
const failLogs = [];
const failRes = await runStartupDiagnostics({
  env: { MONGODB_URI: 'mongodb+srv://u:p@badhost' },
  firebaseInitialized: false,
  getDatabase: async () => {
    throw new Error('Server selection timed out');
  },
  logger: {
    log: (m) => failLogs.push(String(m)),
    warn: (m) => failLogs.push(String(m)),
    error: (m) => failLogs.push(String(m)),
  },
  onMongoStatus: (s) => {
    failedMongoStatus = s;
  },
});
check(
  'Failed MongoDB ping logs FAILED cleanly without crashing and sets status=error',
  failRes.mongoConnected === false &&
    failedMongoStatus === 'error' &&
    failLogs.some((l) => l.includes('Live MongoDB GridFS ping: FAILED'))
);

// 4. Google Drive Sync partial OAuth, invalid Service Account JSON, missing key file & live probe tests
const driveSync = require('../backend/services/driveSync.js');

// 4a. Partial OAuth identifies exact missing env var name without leaking secrets
const partialOAuthDiag = collectEnvDiagnostics(
  {
    GOOGLE_DRIVE_OAUTH_CLIENT_ID: 'SECRET_PARTIAL_CLIENT_ID_111',
    GOOGLE_DRIVE_OAUTH_CLIENT_SECRET: 'SECRET_PARTIAL_CLIENT_SECRET_222',
  },
  { firebaseInitialized: false, serviceAccountFileExists: false }
);
const partialOAuthText = formatEnvDiagnostics(partialOAuthDiag);
check(
  'Partial OAuth flags exact missing GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN without leaking values',
  partialOAuthDiag.drive.hasOAuthPartial === true &&
    partialOAuthDiag.drive.missingVars.includes('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN') &&
    partialOAuthText.includes('GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN=MISSING') &&
    !partialOAuthText.includes('SECRET_PARTIAL_CLIENT_ID_111') &&
    !partialOAuthText.includes('SECRET_PARTIAL_CLIENT_SECRET_222'),
  JSON.stringify(partialOAuthDiag.drive)
);

// 4b. Service Account with malformed JSON + missing folder ID warns clearly and leaks zero JSON
const badSaDiag = collectEnvDiagnostics(
  {
    GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: '{bad-json-SUPER_SECRET_SA_KEY_999',
  },
  { firebaseInitialized: false, serviceAccountFileExists: false }
);
const badSaText = formatEnvDiagnostics(badSaDiag);
check(
  'Malformed GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON and missing GOOGLE_DRIVE_FOLDER_ID are flagged safely',
  badSaDiag.drive.serviceAccountJsonValid === false &&
    badSaDiag.drive.missingVars.includes('GOOGLE_DRIVE_FOLDER_ID') &&
    badSaText.includes('SET (INVALID JSON!)') &&
    !badSaText.includes('SUPER_SECRET_SA_KEY_999'),
  JSON.stringify(badSaDiag.drive)
);

// 4c. Missing local GOOGLE_DRIVE_KEY_FILE warns about Render container
const missingKeyFileDiag = collectEnvDiagnostics(
  {
    GOOGLE_DRIVE_KEY_FILE: './nonexistent/drive-sa-secret.json',
    GOOGLE_DRIVE_FOLDER_ID: '1FolderIdTest1234567890',
  },
  { firebaseInitialized: false, serviceAccountFileExists: false }
);
const missingKeyFileText = formatEnvDiagnostics(missingKeyFileDiag);
check(
  'Missing GOOGLE_DRIVE_KEY_FILE logs FILE MISSING warning for Render',
  missingKeyFileDiag.drive.keyFileExists === false &&
    missingKeyFileText.includes('SET (FILE MISSING on host!)') &&
    missingKeyFileDiag.drive.warnings.some((w) => w.includes('Render')),
  JSON.stringify(missingKeyFileDiag.drive)
);

// 4d. Live Drive probe CONNECTED & FAILED (invalid_grant hint)
let reportedDriveStatus = null;
const probeLogs = [];
const probeOkRes = await runStartupDiagnostics({
  env: FAKE_SECRETS,
  firebaseInitialized: true,
  driveSync: {
    diagnoseConnection: async () => ({
      ok: true,
      status: 'connected',
      mode: 'oauth',
      rootFolderName: 'SSG Document Archive',
      documentsSubfolderResolved: true,
      error: null,
      hint: null,
    }),
  },
  logger: {
    log: (m) => probeLogs.push(String(m)),
    warn: (m) => probeLogs.push(String(m)),
    error: (m) => probeLogs.push(String(m)),
  },
  onDriveStatus: (s) => {
    reportedDriveStatus = s;
  },
});
check(
  'Live Google Drive probe logs CONNECTED and updates onDriveStatus callback',
  probeOkRes.driveProbe?.ok === true &&
    reportedDriveStatus === 'connected' &&
    probeLogs.some((l) => l.includes('Live Google Drive Sync probe: CONNECTED')),
  JSON.stringify({ reportedDriveStatus, probeLogs })
);

const classifiedGrant = driveSync.classifyDriveError({
  response: { status: 400, data: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } },
  message: 'invalid_grant',
});
check(
  'classifyDriveError() maps invalid_grant to refresh-token Render fix hint',
  /GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN/i.test(classifiedGrant.hint) && /7 days|expired/i.test(classifiedGrant.hint),
  JSON.stringify(classifiedGrant)
);

const classifiedNotFound = driveSync.classifyDriveError({
  code: 404,
  message: 'File not found: 1AbC',
});
check(
  'classifyDriveError() maps 404 to needsPermission=true, communicationOk=true, and ask-permission hint',
  classifiedNotFound.needsPermission === true &&
    classifiedNotFound.communicationOk === true &&
    /ask permission/i.test(classifiedNotFound.hint) &&
    /GOOGLE_DRIVE_FOLDER_ID/i.test(classifiedNotFound.hint),
  JSON.stringify(classifiedNotFound)
);

// 4e. Live Drive probe COMMUNICATION OK — NEEDS FOLDER PERMISSION state
let permDriveStatus = null;
const permProbeLogs = [];
const permProbeRes = await runStartupDiagnostics({
  env: FAKE_SECRETS,
  firebaseInitialized: true,
  driveSync: {
    diagnoseConnection: async () => ({
      ok: false,
      status: 'needs_permission',
      communication: 'ok',
      permissionRequired: true,
      authenticatedAccount: 'other-account@gmail.com',
      mode: 'oauth',
      code: 404,
      error: 'notFound',
      hint: 'Ask permission (Editor access) for the Google Drive folder first!',
    }),
  },
  logger: {
    log: (m) => permProbeLogs.push(String(m)),
    warn: (m) => permProbeLogs.push(String(m)),
    error: (m) => permProbeLogs.push(String(m)),
  },
  onDriveStatus: (s) => {
    permDriveStatus = s;
  },
});
check(
  'Live Drive probe logs COMMUNICATION OK — NEEDS FOLDER PERMISSION and asks permission first',
  permProbeRes.driveProbe?.status === 'needs_permission' &&
    permDriveStatus === 'needs_permission' &&
    permProbeLogs.some((l) => l.includes('COMMUNICATION OK — NEEDS FOLDER PERMISSION')) &&
    permProbeLogs.some((l) => /Ask permission.*Google Drive folder first/i.test(l)) &&
    permProbeLogs.some((l) => l.includes('other-account@gmail.com')),
  JSON.stringify({ permDriveStatus, permProbeLogs })
);

check(
  'normalizeDriveFolderId() extracts bare folder ID from full Drive URL, query params, or quotes',
  driveSync.normalizeDriveFolderId('https://drive.google.com/drive/folders/1AbC_XyZ-987?usp=sharing') === '1AbC_XyZ-987' &&
    driveSync.normalizeDriveFolderId('"1AbC_XyZ-987"') === '1AbC_XyZ-987' &&
    driveSync.normalizeDriveFolderId('  1AbC_XyZ-987?usp=drive_link  ') === '1AbC_XyZ-987',
  String(driveSync.normalizeDriveFolderId('https://drive.google.com/drive/folders/1AbC_XyZ-987?usp=sharing'))
);

console.log('\n=== Results Summary ===');
for (const line of results) console.log(line);
if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
} else {
  console.log('\n✅ All checks passed.');
}
