/**
 * TDD Regression Suite: PPMP Inspector Attached Document / Resolution Preview
 *
 * Seams verified:
 *   1. Pure resolution-matching & preview-options seam (`src/utils/ppmpDocumentPreviewHelpers.js`)
 *   2. Real `documentService.getDocumentUrl()` + `mongoStore.getUrl()` open -> close -> reopen
 *      live `blob:` URL lifecycle (prevents Chrome/Edge "It may have been moved, edited, or deleted")
 *   3. `PPMPInspectorDrawer.jsx` + `DocumentPreviewWidget.jsx` UI & lifecycle contract
 *
 * Run: node scripts/ppmp-inspector-preview-tdd.mjs
 */

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const { build: esbuild } = require('esbuild');

let failed = 0;
const results = [];
const check = (label, ok, detail = '') => {
  if (ok) results.push(`ok   ${label}`);
  else {
    failed += 1;
    results.push(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

// ════════════════════════════════════════════════════════════════════════════
// SLICE 1: Pure PPMP Attached-Resolution Resolver & Preview Options Seam
// ════════════════════════════════════════════════════════════════════════════
console.log('=== Slice 1: Pure PPMP Attached-Resolution Resolver & Preview Options ===');

const helperPath = path.join(ROOT, 'src/utils/ppmpDocumentPreviewHelpers.js');
check(
  'src/utils/ppmpDocumentPreviewHelpers.js exists',
  fs.existsSync(helperPath),
  'Missing src/utils/ppmpDocumentPreviewHelpers.js'
);

if (fs.existsSync(helperPath)) {
  const helpers = await import(`file:///${helperPath.replace(/\\/g, '/')}?t=${Date.now()}`);

  const repoDocs = [
    {
      id: 'doc-sound-hub',
      title: "A RESOLUTION TO PROPOSE A 'CTU SOUND HUB' PROJECT",
      documentNumber: 'RESOLUTION NO. 012 SERIES OF 2026-2027',
      originalFileName: 'CTU-Sound-Hub-Reso-012.pdf',
      storageType: 'mongodb',
      mongoFileId: '507f1f77bcf86cd799439012',
    },
    {
      id: 'doc-coffee',
      title: 'RESOLUTION FOR COFFEE MAKER',
      documentNumber: 'RESOLUTION NO. 000',
      originalFileName: 'Coffee-Maker-Reso.docx',
      storageType: 'mongodb',
      mongoFileId: '507f1f77bcf86cd799439013',
    },
    {
      id: 'doc-usb',
      title: 'BSIT STARTER USB',
      documentNumber: 'RESOLUTION NO. 1 2025',
      originalFileName: 'BSIT-USB-Reso.pdf',
      storageType: 'mongodb',
      mongoFileId: '507f1f77bcf86cd799439014',
    },
  ];

  // 1a. Direct resolutionDocumentId match (top-level & item.raw fallback)
  check(
    'extractPpmpResolutionDocId() reads top-level item.resolutionDocumentId',
    helpers.extractPpmpResolutionDocId({ resolutionDocumentId: '  doc-sound-hub  ' }) === 'doc-sound-hub'
  );
  check(
    'extractPpmpResolutionDocId() falls back to item.raw.resolutionDocumentId',
    helpers.extractPpmpResolutionDocId({ raw: { resolutionDocumentId: 'doc-coffee' } }) === 'doc-coffee'
  );
  check(
    'extractPpmpResolutionDocId() returns null when unset or blank',
    helpers.extractPpmpResolutionDocId({ resolutionDocumentId: '   ' }) === null &&
      helpers.extractPpmpResolutionDocId(null) === null
  );

  const byId = helpers.resolveAttachedPpmpDocument(
    { id: 'ppmp-1', resolutionDocumentId: 'doc-sound-hub', resolution: 'RESOLUTION NO. 000' },
    repoDocs
  );
  check(
    'resolveAttachedPpmpDocument() prioritizes explicit resolutionDocumentId over resolution text',
    byId?.id === 'doc-sound-hub',
    JSON.stringify(byId)
  );

  // 1b. Legacy PPMP without resolutionDocumentId matches by normalized resolution number / title
  const legacyByNumber = helpers.resolveAttachedPpmpDocument(
    { id: 'ppmp-2', resolution: '  resolution no. 012   series of 2026-2027 ' },
    repoDocs
  );
  check(
    'resolveAttachedPpmpDocument() matches legacy PPMP by normalized documentNumber',
    legacyByNumber?.id === 'doc-sound-hub',
    JSON.stringify(legacyByNumber)
  );

  const legacyWithPrefix = helpers.resolveAttachedPpmpDocument(
    { id: 'ppmp-3', raw: { resolutionRef: 'Resolution: RESOLUTION NO. 1 2025' } },
    repoDocs
  );
  check(
    'resolveAttachedPpmpDocument() strips leading "Resolution:" prefix on legacy item.raw.resolutionRef',
    legacyWithPrefix?.id === 'doc-usb',
    JSON.stringify(legacyWithPrefix)
  );

  // 1c. Never falsely matches empty / generic placeholder strings
  const genericNone = helpers.resolveAttachedPpmpDocument(
    { id: 'ppmp-4', resolution: 'Approved Allocation' },
    repoDocs
  );
  const blankNone = helpers.resolveAttachedPpmpDocument(
    { id: 'ppmp-5', resolution: 'N/A' },
    repoDocs
  );
  check(
    'resolveAttachedPpmpDocument() returns null for placeholder/unmatched resolution strings',
    genericNone === null && blankNone === null,
    JSON.stringify({ genericNone, blankNone })
  );

  // 1d. Canonical preview options preserve all bug fixes (inline, freshBlobUrl, throwOnError)
  const defaultOpts = helpers.buildInspectorPreviewRequestOptions(false);
  const forcedOpts = helpers.buildInspectorPreviewRequestOptions(true);
  check(
    'buildInspectorPreviewRequestOptions() sets disposition=inline, freshBlobUrl=true, throwOnError=true',
    defaultOpts.disposition === 'inline' &&
      defaultOpts.freshBlobUrl === true &&
      defaultOpts.throwOnError === true &&
      defaultOpts.fresh === false &&
      forcedOpts.fresh === true &&
      forcedOpts.freshBlobUrl === true,
    JSON.stringify({ defaultOpts, forcedOpts })
  );

  // ════════════════════════════════════════════════════════════════════════════
  // SLICE 2: Real mongoStore + documentService Preview Lifecycle (Open -> Close -> Reopen)
  // ════════════════════════════════════════════════════════════════════════════
  console.log('\n=== Slice 2: Live blob: URL Lifecycle Across PPMP Inspector Open -> Close -> Reopen ===');

  let seq = 0;
  let fetchCount = 0;
  const liveBlobs = new Set();
  const revokedBlobs = new Set();
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origFetch = globalThis.fetch;

  URL.createObjectURL = () => {
    seq += 1;
    const u = `blob:https://app.test/ppmp-reso-${seq}`;
    liveBlobs.add(u);
    return u;
  };
  URL.revokeObjectURL = (u) => {
    liveBlobs.delete(u);
    revokedBlobs.add(u);
  };
  globalThis.fetch = async (url, init) => {
    fetchCount += 1;
    // Security guard: verify Bearer header is sent and NO ?token= in URL
    if (String(url).includes('token=') || !String(init?.headers?.Authorization || '').startsWith('Bearer ')) {
      return { ok: false, status: 401, headers: new Headers(), blob: async () => new Blob() };
    }
    return {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/pdf' }),
      blob: async () => new Blob(['%PDF-1.7 PPMP Resolution'], { type: 'application/pdf' }),
    };
  };

  const tmpDir = path.join(ROOT, 'node_modules/.tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const outDocSvc = path.join(tmpDir, 'tdd-ppmp-inspector-docsvc.mjs');

  await esbuild({
    entryPoints: [path.join(ROOT, 'src/services/documentService.js')],
    bundle: true,
    format: 'esm',
    platform: 'node',
    define: {
      'import.meta.env': JSON.stringify({
        VITE_FILE_STORE: 'mongodb',
        VITE_MONGODB_BACKEND_URL: 'https://api.example.test',
      }),
    },
    outfile: outDocSvc,
    plugins: [
      {
        name: 'mock-fb-ppmp-preview',
        setup(b) {
          b.onResolve({ filter: /^firebase\// }, (a) => ({ path: a.path, namespace: 'fb' }));
          b.onLoad({ filter: /.*/, namespace: 'fb' }, () => ({
            contents:
              'export const addDoc=()=>{},collection=()=>{},deleteDoc=()=>{},doc=()=>{},getDoc=()=>{},getDocs=()=>{},limit=()=>{},onSnapshot=()=>{},orderBy=()=>{},query=()=>{},serverTimestamp=()=>{},setDoc=()=>{},updateDoc=()=>{},writeBatch=()=>{},where=()=>{};',
            loader: 'js',
          }));
          b.onResolve({ filter: /firebaseConfig/ }, () => ({ path: 'fc', namespace: 'fc' }));
          b.onLoad({ filter: /.*/, namespace: 'fc' }, () => ({
            contents:
              'export const db={}; export const storage={}; export const auth={ currentUser: { getIdToken: async () => "fake-jwt-ppmp" } };',
            loader: 'js',
          }));
          b.onResolve({ filter: /firebaseStore\.js$/ }, () => ({ path: 'fbs', namespace: 'fbs' }));
          b.onLoad({ filter: /.*/, namespace: 'fbs' }, () => ({
            contents: 'export const firebaseStore = { name: "firebase", getUrl: async () => null };',
            loader: 'js',
          }));
          b.onResolve({ filter: /localStore\.js$/ }, () => ({ path: 'ls', namespace: 'ls' }));
          b.onLoad({ filter: /.*/, namespace: 'ls' }, () => ({
            contents: 'export const localStore = { name: "local", getUrl: async () => null };',
            loader: 'js',
          }));
        },
      },
    ],
  });

  const { getDocumentUrl } = await import(`file:///${outDocSvc.replace(/\\/g, '/')}?t=${Date.now()}`);
  const { canPreviewInline } = await import(
    `file:///${path.join(ROOT, 'src/utils/documentLabels.js').replace(/\\/g, '/')}?t=${Date.now()}`
  );

  const attachedPdf = repoDocs[0];
  const url1 = await getDocumentUrl(attachedPdf, helpers.buildInspectorPreviewRequestOptions(false));
  check(
    'First open in PPMP Inspector fetches PDF via Bearer header and yields live blob: URL',
    liveBlobs.has(url1) && fetchCount === 1,
    `url1=${url1}, live=${liveBlobs.has(url1)}, fetches=${fetchCount}`
  );

  // Simulate Inspector close + browser/Edge evicting the previous blob: URL
  URL.revokeObjectURL(url1);
  const url2 = await getDocumentUrl(attachedPdf, helpers.buildInspectorPreviewRequestOptions(false));
  check(
    'Re-opening PPMP Inspector mints a fresh LIVE blob: URL from cached bytes with 0 extra network calls',
    liveBlobs.has(url2) && !revokedBlobs.has(url2) && url2 !== url1 && fetchCount === 1,
    `url2=${url2}, live=${liveBlobs.has(url2)}, fetches=${fetchCount}`
  );

  // Forced retry refetches cleanly
  const url3 = await getDocumentUrl(attachedPdf, helpers.buildInspectorPreviewRequestOptions(true));
  check(
    'Forced retry in PPMP Inspector refetches from backend and yields a live blob: URL',
    liveBlobs.has(url3) && fetchCount === 2,
    `url3=${url3}, fetches=${fetchCount}`
  );

  // DOCX attached resolution is detected as non-inline-previewable (triggers Word fallback panel)
  check(
    'DOCX resolution triggers non-inline fallback instead of broken PDF iframe',
    canPreviewInline(repoDocs[1].originalFileName) === false &&
      canPreviewInline(repoDocs[0].originalFileName) === true
  );

  URL.createObjectURL = origCreate;
  URL.revokeObjectURL = origRevoke;
  globalThis.fetch = origFetch;
}

// ════════════════════════════════════════════════════════════════════════════
// SLICE 3: PPMPInspectorDrawer.jsx Inline Resolution Reader Wiring Contract
// ════════════════════════════════════════════════════════════════════════════
console.log('\n=== Slice 3: PPMPInspectorDrawer.jsx Attached Resolution Viewer Contract ===');

const inspectorSrc = fs.readFileSync(
  path.join(ROOT, 'src/components/Finance/PPMPInspectorDrawer.jsx'),
  'utf8'
);

check(
  'PPMPInspectorDrawer.jsx mounts DocumentPreviewWidget so officers can read the attached Resolution inline',
  inspectorSrc.includes('DocumentPreviewWidget') &&
    /from\s+['"]\.\.\/BudgetForm\/DocumentPreviewWidget(?:\.jsx)?['"]/.test(inspectorSrc),
  'PPMPInspectorDrawer.jsx does not import/render DocumentPreviewWidget'
);

check(
  'PPMPInspectorDrawer.jsx uses resolveAttachedPpmpDocument & extractPpmpResolutionDocId (supports linked + legacy resolutions)',
  inspectorSrc.includes('resolveAttachedPpmpDocument') &&
    inspectorSrc.includes('extractPpmpResolutionDocId'),
  'PPMPInspectorDrawer.jsx does not use ppmpDocumentPreviewHelpers'
);

check(
  'PPMPInspectorDrawer.jsx removes the broken silent-catch { download: true } window.open hack',
  !/getDocumentUrl\([^)]*\{\s*download:\s*true\s*\}/.test(inspectorSrc),
  'Found legacy broken getDocumentUrl(d, { download: true }) in PPMPInspectorDrawer.jsx'
);

check(
  'PPMPInspectorDrawer.jsx NEVER calls raw URL.revokeObjectURL() (prevents poisoning mongoStore._urls cache)',
  !/URL\.revokeObjectURL\(/.test(inspectorSrc),
  'PPMPInspectorDrawer.jsx calls URL.revokeObjectURL() directly'
);

check(
  'PPMPInspectorDrawer.jsx provides an explicit Read/View Attached Resolution control',
  /Read Resolution|View Resolution|Hide Resolution/i.test(inspectorSrc),
  'Missing explicit Read/View/Hide Resolution toggle button in PPMPInspectorDrawer.jsx'
);

console.log('\n=== Results Summary ===');
for (const line of results) console.log(line);
if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All checks passed.');
