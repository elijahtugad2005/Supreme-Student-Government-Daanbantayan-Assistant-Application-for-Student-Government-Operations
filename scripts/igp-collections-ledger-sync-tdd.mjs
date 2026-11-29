/**
 * TDD & Bug-Diagnosis Regression Suite for IGP Collections & Financial Ledger Sync
 *
 * Reproduces & prevents:
 *  1. Case-sensitivity bug in computeIgpCollectionMetrics & buildIgpEnterpriseChartData
 *     where UPPERCASE Firestore projectType ('VENDING_MACHINE', 'LOCKER_RENTAL', 'FUTURE_IGP')
 *     and locker status ('OCCUPIED') caused KPI cards to show ₱0.00 and 0 / 30.
 *  2. Unlinked historical `igpCollections` (e.g. ₱480.00 total) being hidden inside
 *     an opaque "Opening / Ceiling" instead of appearing as visible +Collection income
 *     rows in the Append-Only Financial Ledger alongside the -₱41.93 expense.
 *  3. Zero double-counting when a collection IS already linked to a `transactions` doc.
 *
 * Run: node scripts/igp-collections-ledger-sync-tdd.mjs
 */

import assert from 'node:assert/strict';
import {
  computeIgpCollectionMetrics,
  buildIgpEnterpriseChartData,
} from '../src/utils/budgetAnalyticsHelpers.js';
import {
  computeLedgerRunningTrail,
  computeLedgerBridgeSummary,
  filterLedgerTrail,
  LEDGER_DIRECTIONS,
} from '../src/utils/ledgerRunningBalance.js';
import { computeAuthoritativeFundBalanceCentavos } from '../src/utils/financeLedgerReconciliation.js';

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
// SLICE 1: IGP KPI Cards & Chart Buckets (UPPERCASE Firestore values)
// ════════════════════════════════════════════════════════════════════════════
const uppercaseCollections = [
  {
    id: 'col_vending_1',
    projectType: 'VENDING_MACHINE',
    projectName: 'Campus Vending Machine',
    amountCentavos: 230_00,
    amountPHP: 230,
    location: { buildingName: 'Student Center', specificSpot: 'Ground Floor Cafeteria Hallway' },
    collectedBy: { name: 'Admin User' },
    collectedAt: '2026-11-05T10:05:56.000Z',
    createdAt: '2026-11-05T10:05:56.000Z',
  },
  {
    id: 'col_locker_1',
    projectType: 'LOCKER_RENTAL',
    projectName: 'Locker Rental: HM-L01',
    lockerId: 'HM-L01',
    amountCentavos: 150_00,
    amountPHP: 150,
    collectedBy: { name: 'Admin User' },
    notes: 'Rented HM-L01 to Bliza Tayo for 1 month(s)',
    collectedAt: '2026-11-10T08:00:00.000Z',
    createdAt: '2026-11-10T08:00:00.000Z',
  },
  {
    id: 'col_future_1',
    projectType: 'FUTURE_IGP',
    projectName: 'Printing Kiosk',
    amountCentavos: 100_00,
    amountPHP: 100,
    collectedBy: { name: 'Admin User' },
    collectedAt: '2026-11-12T09:00:00.000Z',
    createdAt: '2026-11-12T09:00:00.000Z',
  },
];

const lockers = [
  { lockerId: 'HM-L01', status: 'OCCUPIED', monthlyRatePHP: 150 },
  ...Array.from({ length: 29 }, (_, i) => ({
    lockerId: `L-${i + 2}`,
    status: 'AVAILABLE',
    monthlyRatePHP: 150,
  })),
];

const metrics = computeIgpCollectionMetrics(uppercaseCollections, lockers);
check(
  'computeIgpCollectionMetrics counts UPPERCASE VENDING_MACHINE/LOCKER_RENTAL/FUTURE_IGP collections (₱480.00 total)',
  metrics.totalPHP === 480 &&
    metrics.vendingPHP === 230 &&
    metrics.lockersPHP === 150 &&
    metrics.customPHP === 100,
  `got total=${metrics.totalPHP}, vending=${metrics.vendingPHP}, lockers=${metrics.lockersPHP}, custom=${metrics.customPHP}`
);
check(
  'computeIgpCollectionMetrics counts UPPERCASE OCCUPIED lockers (1 / 30, 29 available)',
  metrics.occupiedLockers === 1 && metrics.availableLockers === 29 && metrics.totalLockers === 30,
  `got occupied=${metrics.occupiedLockers}, available=${metrics.availableLockers}, total=${metrics.totalLockers}`
);

const chartBuckets = buildIgpEnterpriseChartData(uppercaseCollections);
const bucketNames = chartBuckets.map((b) => b.name);
check(
  'buildIgpEnterpriseChartData maps UPPERCASE projectTypes to clean labels (Vending Machines, Campus Lockers, Custom IGP Projects)',
  bucketNames.includes('Vending Machines') &&
    bucketNames.includes('Campus Lockers') &&
    bucketNames.includes('Custom IGP Projects'),
  `got buckets=${JSON.stringify(chartBuckets)}`
);

// ════════════════════════════════════════════════════════════════════════════
// SLICE 2: Unlinked Historical IGP Collections Appear as Visible Ledger Inflows
// ════════════════════════════════════════════════════════════════════════════
const fundAccounts = [
  {
    id: 'fund_igp_main',
    name: 'Income-Generating Projects (IGP)',
    topLevelCategory: 'IGP',
    bankAccountReference: 'Custodial Lockbox',
    balanceCentavos: 438_07,
  },
];

const expenseOnlyTxs = [
  {
    id: 'tx_inv_1',
    refNumber: 'INV-IGP-652050',
    fundAccountId: 'fund_igp_main',
    fundCategory: 'IGP',
    transactionType: 'expense',
    expensePurpose: 'Inventory Procurement: Bondpaper',
    description: 'Procured 7 units of "Bondpaper" @ ₱5.99/unit',
    amountCentavos: 41_93,
    status: 'posted',
    createdAt: '2026-11-27T08:00:00.000Z',
  },
];

const trail = computeLedgerRunningTrail(expenseOnlyTxs, fundAccounts, uppercaseCollections);
const igpRows = filterLedgerTrail(trail.rows, {
  selectedPools: ['IGP'],
  direction: LEDGER_DIRECTIONS.ALL,
  sortOrder: 'oldest',
});
const igpInflows = filterLedgerTrail(trail.rows, {
  selectedPools: ['IGP'],
  direction: LEDGER_DIRECTIONS.INFLOWS,
  sortOrder: 'oldest',
});
const bridge = computeLedgerBridgeSummary(trail, ['IGP'], fundAccounts);

check(
  'IGP ledger includes all 3 unlinked IGP collection income rows + 1 expense row (4 total rows)',
  igpRows.length === 4 && igpInflows.length === 3,
  `got totalRows=${igpRows.length}, inflows=${igpInflows.length}`
);
check(
  'IGP chronological running trail shows ₱0 -> ₱230 -> ₱380 -> ₱480 -> ₱438.07',
  igpRows.length === 4 &&
    igpRows[0].beforeCentavos === 0 &&
    igpRows[0].afterCentavos === 230_00 &&
    igpRows[1].afterCentavos === 380_00 &&
    igpRows[2].afterCentavos === 480_00 &&
    igpRows[3].beforeCentavos === 480_00 &&
    igpRows[3].afterCentavos === 438_07,
  `got trail=${JSON.stringify(igpRows.map((r) => ({ id: r.tx.id, before: r.beforeCentavos, after: r.afterCentavos })))}`
);
check(
  'IGP Bridge Summary shows Inflows (3) = ₱480.00 - Expenses (1) = ₱41.93 = Remaining ₱438.07 (no mystery Opening Ceiling)',
  bridge.startingCentavos === 0 &&
    bridge.inflowsCentavos === 480_00 &&
    bridge.inflowCount === 3 &&
    bridge.expensesCentavos === 41_93 &&
    bridge.expenseCount === 1 &&
    bridge.remainingCentavos === 438_07,
  `got bridge=${JSON.stringify(bridge)}`
);
check(
  'Ending balance matches computeAuthoritativeFundBalanceCentavos() exactly (₱438.07)',
  trail.endingBalances.get('fund_igp_main') ===
    computeAuthoritativeFundBalanceCentavos(fundAccounts[0], expenseOnlyTxs, uppercaseCollections)
);

// ════════════════════════════════════════════════════════════════════════════
// SLICE 3: Linked IGP Collections Are NOT Double-Counted
// ════════════════════════════════════════════════════════════════════════════
const linkedTx = {
  id: 'tx_vending_linked',
  refNumber: 'IGP-VND-111222-333',
  fundAccountId: 'fund_igp_main',
  fundCategory: 'IGP',
  transactionType: 'collection',
  expensePurpose: 'Collection',
  amountCentavos: 230_00,
  igpCollectionId: 'col_vending_1',
  status: 'posted',
  createdAt: '2026-11-05T10:05:56.000Z',
};
const mixedTrail = computeLedgerRunningTrail(
  [expenseOnlyTxs[0], linkedTx],
  fundAccounts,
  uppercaseCollections
);
const mixedBridge = computeLedgerBridgeSummary(mixedTrail, ['IGP'], fundAccounts);
check(
  'Linked IGP collection is NOT double-counted (still 3 inflows = ₱480.00, remaining = ₱438.07)',
  mixedBridge.inflowCount === 3 &&
    mixedBridge.inflowsCentavos === 480_00 &&
    mixedBridge.remainingCentavos === 438_07,
  `got inflowCount=${mixedBridge.inflowCount}, inflows=${mixedBridge.inflowsCentavos}, remaining=${mixedBridge.remainingCentavos}`
);

console.log('\n=== Results Summary ===');
for (const line of results) console.log(line);
if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
} else {
  console.log('\n✅ All checks passed.');
}
