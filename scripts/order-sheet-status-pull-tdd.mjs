/**
 * Diagnosing-Bugs & TDD Regression Suite:
 *   Bug: Changing order statuses in Google Sheets (Pending -> Claimed and Claimed -> Pending)
 *   was silently hidden as "Unchanged" (Pending -> Claimed) or blocked in protectedConflicts
 *   (Claimed -> Pending) with no way for Secretariat to detect and apply them on Pull.
 *
 * Seams verified:
 *   1. `createCentralizedOrderSheetOrchestrator.previewPullFromSheet()` detects ALL real
 *      status diffs (`Pending -> Claimed`, `Claimed -> Pending`, `Pending -> Online Paid`, etc.)
 *      in `preview.statusChanges` without breaking default Recording-Only protection.
 *   2. `commitPullFromSheet(preview, { includeStatusChanges: true })` applies Pending <-> Claimed
 *      updates cleanly while keeping `igfSynced` / Finance IGF ledger entries intact.
 *   3. `CentralizedGoogleSheetControl.jsx` renders the detected status changes and opt-in
 *      checkbox so Secretariat can explicitly commit status updates from Google Sheets.
 *
 * Run: node scripts/order-sheet-status-pull-tdd.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createCentralizedOrderSheetOrchestrator,
  COMMERCE_HUB_ORDER_TEMPLATE_COLUMNS,
  getStandardTemplateColumnMappings,
} from '../src/components/Data/centralizedOrderSheetOrchestrator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let failed = 0;
const results = [];
const check = (label, ok, detail = '') => {
  if (ok) results.push(`ok   ${label}`);
  else {
    failed += 1;
    results.push(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
  }
};

const headers = COMMERCE_HUB_ORDER_TEMPLATE_COLUMNS.map((c) => c.header);
const mappings = getStandardTemplateColumnMappings();

function makeEnv(initialOrders, sheetRows) {
  let orders = initialOrders.map((o) => ({ ...o }));
  let settings = {
    spreadsheetId: 'sheet-ranize-001',
    spreadsheetTitle: 'SSG Commerce Hub Orders',
    sheetTitle: 'Commerce Hub Orders',
    columnMappings: mappings,
  };
  const auditEntries = [];

  const orchestrator = createCentralizedOrderSheetOrchestrator({
    actorUser: { uid: 'sec-ranize', role: 'secretary', name: 'Ranize', email: 'ranize@ctu.edu.ph' },
    settingsRepo: {
      get: async () => settings,
      save: async (next) => {
        settings = next;
        return next;
      },
    },
    ordersRepo: {
      listAll: async () => orders.map((o) => ({ ...o })),
      upsertBatch: async (items) => {
        let created = 0;
        let updated = 0;
        for (const item of items) {
          const idx = orders.findIndex(
            (o) =>
              (item.docId && o.docId === item.docId) ||
              String(o.orderId || '').toUpperCase() === String(item.orderId || '').toUpperCase()
          );
          if (idx >= 0) {
            orders[idx] = { ...orders[idx], ...item };
            updated += 1;
          } else {
            orders.push({ ...item, docId: `new-${orders.length + 1}` });
            created += 1;
          }
        }
        return { created, updated };
      },
    },
    sheetsGateway: {
      readTabValues: async () => ({ headers, rows: sheetRows }),
    },
    auditLogger: {
      log: async (entry) => auditEntries.push(entry),
    },
  });

  return {
    orchestrator,
    getOrders: () => orders,
    auditEntries,
  };
}

const seedOrders = [
  {
    docId: 'd1',
    orderId: 'SSGDB-001',
    orderStatus: 'Pending',
    claimed: false,
    igfSynced: false,
    stockClaimDeducted: false,
    customerInfo: { fullName: 'Alice Reyes', email: 'alice@ctu.edu.ph' },
    productInfo: { productName: 'CTU Lanyard', size: 'N/A', color: 'N/A', quantity: 1, pricePerUnit: 100, totalPrice: 100 },
    paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
  },
  {
    docId: 'd2',
    orderId: 'SSGDB-002',
    orderStatus: 'Claimed',
    claimed: true,
    claimedBy: 'Officer Kim',
    igfSynced: true,
    igfTransactionId: 'tx-igf-002',
    stockClaimDeducted: true,
    customerInfo: { fullName: 'Bob Cruz', email: 'bob@ctu.edu.ph' },
    productInfo: { productName: 'CTU Lanyard', size: 'N/A', color: 'N/A', quantity: 1, pricePerUnit: 100, totalPrice: 100 },
    paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
  },
  {
    docId: 'd3',
    orderId: 'SSGDB-003',
    orderStatus: 'Pending',
    claimed: false,
    igfSynced: false,
    stockClaimDeducted: false,
    customerInfo: { fullName: 'Cara Lim', email: 'cara@ctu.edu.ph' },
    productInfo: { productName: 'SSG Shirt', size: 'M', color: 'Maroon', quantity: 1, pricePerUnit: 350, totalPrice: 350 },
    paymentInfo: { paymentMethod: 'Online', referenceNumber: 'GC-777' },
  },
];

const sheetRows = [
  // Pending -> Claimed in Google Sheets
  ['SSGDB-001', 'Alice Reyes', 'alice@ctu.edu.ph', '', '', '', '', 'CTU Lanyard', 'N/A', 'N/A', '1', '100', '100', 'Claimed', 'Cash', '', 'Pending', '2026-12-01'],
  // Claimed -> Pending in Google Sheets (already IGF synced!)
  ['SSGDB-002', 'Bob Cruz', 'bob@ctu.edu.ph', '', '', '', '', 'CTU Lanyard', 'N/A', 'N/A', '1', '100', '100', 'Pending', 'Cash', '', 'IGF Synced', '2026-12-01'],
  // Pending -> Pending (truly unchanged)
  ['SSGDB-003', 'Cara Lim', 'cara@ctu.edu.ph', '', '', '', '', 'SSG Shirt', 'M', 'Maroon', '1', '350', '350', 'Pending', 'Online', 'GC-777', 'Pending', '2026-12-01'],
];

// 1. Preview detects BOTH Pending -> Claimed and Claimed -> Pending in `statusChanges`
const env1 = makeEnv(seedOrders, sheetRows);
const preview = await env1.orchestrator.previewPullFromSheet();

check(
  'previewPullFromSheet() exposes `statusChanges` array containing both Pending->Claimed and Claimed->Pending',
  Array.isArray(preview.statusChanges) &&
    preview.statusChanges.length === 2 &&
    preview.statusChanges.some((s) => s.orderId === 'SSGDB-001' && s.appStatus === 'Pending' && s.sheetStatus === 'Claimed') &&
    preview.statusChanges.some((s) => s.orderId === 'SSGDB-002' && s.appStatus === 'Claimed' && s.sheetStatus === 'Pending'),
  JSON.stringify(preview.statusChanges)
);

check(
  'Truly unchanged order SSGDB-003 is NOT flagged in statusChanges',
  Array.isArray(preview.statusChanges) &&
    !preview.statusChanges.some((s) => s.orderId === 'SSGDB-003'),
  JSON.stringify(preview.statusChanges)
);

// 2. Default commitPullFromSheet(preview) (without opt-in) preserves strict protection
await env1.orchestrator.commitPullFromSheet(preview);
const afterDefaultCommit = env1.getOrders();
check(
  'Default commitPullFromSheet() without includeStatusChanges keeps Pending & Protected Claimed orders untouched',
  afterDefaultCommit.find((o) => o.orderId === 'SSGDB-001')?.orderStatus === 'Pending' &&
    afterDefaultCommit.find((o) => o.orderId === 'SSGDB-002')?.orderStatus === 'Claimed' &&
    afterDefaultCommit.find((o) => o.orderId === 'SSGDB-002')?.igfSynced === true,
  JSON.stringify(afterDefaultCommit.map((o) => ({ id: o.orderId, status: o.orderStatus, igf: o.igfSynced })))
);

// 3. Opt-in commitPullFromSheet(preview, { includeStatusChanges: true }) updates BOTH statuses while keeping Finance IGF intact!
const env2 = makeEnv(seedOrders, sheetRows);
const preview2 = await env2.orchestrator.previewPullFromSheet();
const commitRes = await env2.orchestrator.commitPullFromSheet(preview2, { includeStatusChanges: true });
const afterOptIn = env2.getOrders();
const o1 = afterOptIn.find((o) => o.orderId === 'SSGDB-001');
const o2 = afterOptIn.find((o) => o.orderId === 'SSGDB-002');
const o3 = afterOptIn.find((o) => o.orderId === 'SSGDB-003');

check(
  'Opt-in commit updates SSGDB-001 from Pending -> Claimed with claimed=true (without creating ghost igfSynced)',
  o1?.orderStatus === 'Claimed' &&
    o1?.claimed === true &&
    o1?.igfSynced === false,
  JSON.stringify(o1)
);

check(
  'Opt-in commit updates SSGDB-002 from Claimed -> Pending with claimed=false WHILE preserving igfSynced=true & igfTransactionId',
  o2?.orderStatus === 'Pending' &&
    o2?.claimed === false &&
    o2?.igfSynced === true &&
    o2?.igfTransactionId === 'tx-igf-002',
  JSON.stringify(o2)
);

check(
  'Opt-in commit reports statusUpdatedCount=2 and leaves unchanged SSGDB-003 intact',
  commitRes.statusUpdatedCount === 2 &&
    commitRes.updated >= 2 &&
    o3?.orderStatus === 'Pending',
  JSON.stringify({ commitRes, o3Status: o3?.orderStatus })
);

// 4. UI Wiring Contract in CentralizedGoogleSheetControl.jsx
const controlSrc = fs.readFileSync(
  path.join(ROOT, 'src/components/Data/CentralizedGoogleSheetControl.jsx'),
  'utf8'
);
check(
  'CentralizedGoogleSheetControl.jsx renders statusChanges preview and opt-in includeStatusChanges checkbox',
  controlSrc.includes('statusChanges') &&
    controlSrc.includes('includeStatusChanges') &&
    /commitPullFromSheet\([^)]*includeStatusChanges/.test(controlSrc),
  'Missing statusChanges display or includeStatusChanges opt-in wiring in CentralizedGoogleSheetControl.jsx'
);

console.log('\n=== Results Summary ===');
for (const line of results) console.log(line);
if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All checks passed.');
