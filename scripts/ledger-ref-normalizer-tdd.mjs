/**
 * ledger-ref-normalizer-tdd.mjs
 * TDD suite for normalized Append-Only Financial Ledger Reference Numbers:
 *   Canonical format: POOL-TYPE-YYYY-XXXX
 *   - POOL: PPMP | FSG | IGF | IGP | FIN
 *   - TYPE: IN | EXP | REV | XFR | ADJ
 *   - YYYY: 4-digit calendar year
 *   - XXXX: 4-char unambiguous uppercase code [A-HJ-NP-Z2-9]
 *
 * Also verifies:
 *   - All ledger writers (financeService, igpProjectService, InventoryProvider, inventoryService)
 *     delegate new records to generateNormalizedLedgerRef().
 *   - Legacy historical refNumbers remain untouched in reconciliation/ledger pipelines.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    console.log(`ok   ${label}`);
    passed += 1;
  } else {
    console.error(`FAIL ${label}${detail ? ` — ${detail}` : ''}`);
    failed += 1;
  }
}

const normalizerPath = path.join(ROOT, 'src/utils/ledgerRefNormalizer.js');
check('src/utils/ledgerRefNormalizer.js exists', fs.existsSync(normalizerPath));

if (fs.existsSync(normalizerPath)) {
  const {
    LEDGER_REF_POOLS,
    LEDGER_REF_TYPES,
    NORMALIZED_LEDGER_REF_REGEX,
    resolveLedgerRefPool,
    resolveLedgerRefType,
    generateNormalizedLedgerRef,
    isNormalizedLedgerRef,
  } = await import('../src/utils/ledgerRefNormalizer.js');

  console.log('\n=== Slice 1: Pool & Transaction Type Resolution ===');
  check(
    'maps Fiscal Year Budget / PPMP account and category to PPMP',
    resolveLedgerRefPool({ fundAccountId: 'fund_fiscal_year_budget' }) === 'PPMP' &&
      resolveLedgerRefPool({ fundCategory: 'FISCAL_YEAR_BUDGET' }) === 'PPMP' &&
      resolveLedgerRefPool({ fundCategory: 'PPMP' }) === 'PPMP'
  );
  check(
    'maps FSG Remittance account and category to FSG',
    resolveLedgerRefPool({ fundAccountId: 'fund_fsg_remittance' }) === 'FSG' &&
      resolveLedgerRefPool({ fundCategory: 'FSG_REMITTANCE' }) === 'FSG' &&
      resolveLedgerRefPool({ fundCategory: 'FSG' }) === 'FSG'
  );
  check(
    'maps IGF account and category to IGF',
    resolveLedgerRefPool({ fundAccountId: 'fund_igf_main' }) === 'IGF' &&
      resolveLedgerRefPool({ fundCategory: 'IGF' }) === 'IGF'
  );
  check(
    'maps IGP account and category to IGP',
    resolveLedgerRefPool({ fundAccountId: 'fund_igp_main' }) === 'IGP' &&
      resolveLedgerRefPool({ fundCategory: 'IGP' }) === 'IGP'
  );
  check(
    'falls back unknown fund pools cleanly to FIN',
    resolveLedgerRefPool({ fundAccountId: 'custom_fund', fundCategory: 'OTHER' }) === 'FIN'
  );

  check(
    'maps inflow transaction types (receipt, collection) to IN',
    resolveLedgerRefType({ transactionType: 'receipt' }) === 'IN' &&
      resolveLedgerRefType({ transactionType: 'collection' }) === 'IN' &&
      resolveLedgerRefType({ transactionType: 'COLLECTION' }) === 'IN'
  );
  check(
    'maps expense transaction types (expense, payment, refund) to EXP',
    resolveLedgerRefType({ transactionType: 'expense' }) === 'EXP' &&
      resolveLedgerRefType({ transactionType: 'EXPENSE' }) === 'EXP' &&
      resolveLedgerRefType({ transactionType: 'payment' }) === 'EXP' &&
      resolveLedgerRefType({ transactionType: 'refund' }) === 'EXP'
  );
  check(
    'maps reversal (type or isReversal flag) to REV',
    resolveLedgerRefType({ transactionType: 'reversal' }) === 'REV' &&
      resolveLedgerRefType({ transactionType: 'collection', isReversal: true }) === 'REV'
  );
  check(
    'maps transfer and adjustment to XFR and ADJ',
    resolveLedgerRefType({ transactionType: 'transfer' }) === 'XFR' &&
      resolveLedgerRefType({ transactionType: 'adjustment' }) === 'ADJ'
  );

  console.log('\n=== Slice 2: Canonical POOL-TYPE-YYYY-XXXX Format & Uniqueness ===');
  const testDate = new Date('2026-12-01T08:00:00.000Z');
  const samples = [
    {
      label: 'PPMP inflow',
      args: { fundAccountId: 'fund_fiscal_year_budget', transactionType: 'receipt', date: testDate },
      prefix: 'PPMP-IN-2026-',
    },
    {
      label: 'PPMP expense',
      args: { fundAccountId: 'fund_fiscal_year_budget', transactionType: 'expense', date: testDate },
      prefix: 'PPMP-EXP-2026-',
    },
    {
      label: 'PPMP reversal',
      args: { fundAccountId: 'fund_fiscal_year_budget', transactionType: 'reversal', date: testDate },
      prefix: 'PPMP-REV-2026-',
    },
    {
      label: 'FSG Remittance inflow',
      args: { fundAccountId: 'fund_fsg_remittance', transactionType: 'receipt', date: testDate },
      prefix: 'FSG-IN-2026-',
    },
    {
      label: 'FSG Remittance expense',
      args: { fundAccountId: 'fund_fsg_remittance', transactionType: 'expense', date: testDate },
      prefix: 'FSG-EXP-2026-',
    },
    {
      label: 'FSG Remittance reversal',
      args: { fundAccountId: 'fund_fsg_remittance', transactionType: 'reversal', date: testDate },
      prefix: 'FSG-REV-2026-',
    },
    {
      label: 'IGF inflow (order / pre-order / manual)',
      args: { fundAccountId: 'fund_igf_main', transactionType: 'collection', date: testDate },
      prefix: 'IGF-IN-2026-',
    },
    {
      label: 'IGF expense (manual / inventory)',
      args: { fundAccountId: 'fund_igf_main', transactionType: 'expense', date: testDate },
      prefix: 'IGF-EXP-2026-',
    },
    {
      label: 'IGF reversal',
      args: { fundAccountId: 'fund_igf_main', transactionType: 'reversal', date: testDate },
      prefix: 'IGF-REV-2026-',
    },
    {
      label: 'IGP inflow (vending / locker / custom)',
      args: { fundAccountId: 'fund_igp_main', transactionType: 'collection', date: testDate },
      prefix: 'IGP-IN-2026-',
    },
    {
      label: 'IGP expense (manual / inventory)',
      args: { fundAccountId: 'fund_igp_main', transactionType: 'expense', date: testDate },
      prefix: 'IGP-EXP-2026-',
    },
    {
      label: 'IGP reversal',
      args: { fundAccountId: 'fund_igp_main', transactionType: 'reversal', date: testDate },
      prefix: 'IGP-REV-2026-',
    },
    {
      label: 'Inter-fund transfer',
      args: { fundAccountId: 'fund_igf_main', transactionType: 'transfer', date: testDate },
      prefix: 'IGF-XFR-2026-',
    },
  ];

  for (const s of samples) {
    const ref = generateNormalizedLedgerRef(s.args);
    check(
      `${s.label} matches ${s.prefix}XXXX (${ref})`,
      ref.startsWith(s.prefix) &&
        isNormalizedLedgerRef(ref) &&
        NORMALIZED_LEDGER_REF_REGEX.test(ref),
      `got "${ref}"`
    );
  }

  // Batch uniqueness check (simulating rapid batch IGF order sync)
  const generatedSet = new Set();
  for (let i = 0; i < 500; i += 1) {
    generatedSet.add(
      generateNormalizedLedgerRef({
        fundAccountId: 'fund_igf_main',
        transactionType: 'collection',
        date: testDate,
      })
    );
  }
  check(
    'generates collision-free refs across 500 tight-loop calls (unique >= 498)',
    generatedSet.size >= 498,
    `unique=${generatedSet.size}`
  );

  check(
    'isNormalizedLedgerRef rejects legacy unnormalized formats without mutating them',
    !isNormalizedLedgerRef('IGF-ORD-ORD-DB-0010-MYR2UL') &&
      !isNormalizedLedgerRef('IGF-ORD-SSGDB-271-XGUDHJ') &&
      !isNormalizedLedgerRef('TXN-846728-692') &&
      !isNormalizedLedgerRef('REV-TXN-846728-692') &&
      !isNormalizedLedgerRef('INV-EXP-IGF-123456') &&
      Boolean(LEDGER_REF_POOLS.PPMP) &&
      Boolean(LEDGER_REF_TYPES.REV)
  );

  console.log('\n=== Slice 3: IGP Project Service Integration ===');
  const { createIgpProjectService } = await import('../src/services/igpProjectService.js');
  const igpTxs = [];
  const igpCollections = new Map();
  const fakeDb = {
    async listLockers() {
      return [];
    },
    async saveLocker() {},
    async listCollections() {
      return [...igpCollections.values()];
    },
    async getCollection(id) {
      return igpCollections.get(id) || null;
    },
    async addCollection(data) {
      const id = `col-${igpCollections.size + 1}`;
      const saved = { id, ...data };
      igpCollections.set(id, saved);
      return saved;
    },
    async deleteCollection(id) {
      igpCollections.delete(id);
    },
    async getIgpFund() {
      return { balanceCentavos: 0 };
    },
    async updateIgpFundBalance(_delta, ledgerMeta) {
      if (ledgerMeta?.postToLedger && ledgerMeta?.transaction) {
        const txId = `tx-${igpTxs.length + 1}`;
        igpTxs.push({ id: txId, ...ledgerMeta.transaction });
        if (ledgerMeta.collectionId && igpCollections.has(ledgerMeta.collectionId)) {
          const existing = igpCollections.get(ledgerMeta.collectionId);
          igpCollections.set(ledgerMeta.collectionId, {
            ...existing,
            ledgerTxId: txId,
            ledgerRefNumber: ledgerMeta.transaction.refNumber,
          });
        }
        return {
          balanceCentavos: 0,
          ledgerTxId: txId,
          ledgerRefNumber: ledgerMeta.transaction.refNumber,
        };
      }
      return { balanceCentavos: 0 };
    },
    async logAudit() {},
  };

  const igpSvc = createIgpProjectService({ db: fakeDb });
  const actor = { uid: 'u1', name: 'Sec. Test', role: 'secretary' };
  const col = await igpSvc.recordVendingCollection(
    { amountPHP: 250, location: { buildingName: 'Admin', specificSpot: 'Lobby' } },
    actor
  );
  await igpSvc.deleteVendingCollection(col.id, 'Duplicate entry', actor);

  check(
    'IGP vending collection emits normalized IGP-IN-YYYY-XXXX refNumber',
    igpTxs.length >= 1 &&
      igpTxs[0].refNumber.startsWith(`IGP-IN-${new Date().getFullYear()}-`) &&
      isNormalizedLedgerRef(igpTxs[0].refNumber),
    `got "${igpTxs[0]?.refNumber}"`
  );
  check(
    'IGP reversal emits normalized IGP-REV-YYYY-XXXX refNumber',
    igpTxs.length >= 2 &&
      igpTxs[1].refNumber.startsWith(`IGP-REV-${new Date().getFullYear()}-`) &&
      isNormalizedLedgerRef(igpTxs[1].refNumber),
    `got "${igpTxs[1]?.refNumber}"`
  );

  console.log('\n=== Slice 4: All Ledger Writers Wired & Zero Legacy Generators Left ===');
  const financeSrc = fs.readFileSync(path.join(ROOT, 'src/services/financeService.js'), 'utf8');
  const igpSrc = fs.readFileSync(path.join(ROOT, 'src/services/igpProjectService.js'), 'utf8');
  const invProviderSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/InventoryContext/InventoryProvider.jsx'),
    'utf8'
  );
  const invServiceSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/inventoryService.js'),
    'utf8'
  );

  check(
    'financeService.js imports generateNormalizedLedgerRef and removes legacy TXN-/IGF-ORD-/REV- templates',
    financeSrc.includes('generateNormalizedLedgerRef') &&
      !financeSrc.includes('`TXN-${Date.now()') &&
      !financeSrc.includes('`REV-${orig.refNumber}`') &&
      !financeSrc.includes('`IGF-${Date.now()') &&
      !financeSrc.includes('`IGF-ORD-${safeOrderId}') &&
      !financeSrc.includes('`REV-IGF-${safeOrderId}')
  );
  check(
    'igpProjectService.js imports generateNormalizedLedgerRef and removes legacy IGP-VND/REV-IGP templates',
    igpSrc.includes('generateNormalizedLedgerRef') &&
      !igpSrc.includes("'IGP-VND'") &&
      !igpSrc.includes("'REV-IGP'")
  );
  check(
    'InventoryProvider.jsx imports generateNormalizedLedgerRef and removes legacy INV-/INV-EXP- templates',
    invProviderSrc.includes('generateNormalizedLedgerRef') &&
      !invProviderSrc.includes('`INV-${fundSource}') &&
      !invProviderSrc.includes('`INV-EXP-${fundSource}')
  );
  check(
    'inventoryService.js imports generateNormalizedLedgerRef and removes legacy INV- template',
    invServiceSrc.includes('generateNormalizedLedgerRef') &&
      !invServiceSrc.includes('`INV-${fundSource}')
  );

  console.log('\n=== Slice 5: Legacy Records Preserved Intact in Ledger & IGF Guard ===');
  const { hasActiveOrderIgfCredit } = await import('../src/utils/orderIgfSyncGuard.js');
  const legacyCheck = hasActiveOrderIgfCredit(
    { docId: 'doc-10', orderId: 'ORD-DB-0010' },
    [
      {
        id: 'tx-legacy-1',
        refNumber: 'IGF-ORD-ORD-DB-0010-MYR2UL',
        fundAccountId: 'fund_igf_main',
        transactionType: 'collection',
        source: 'MERCHANDISE_ORDER',
        status: 'posted',
        orderId: 'ORD-DB-0010',
        orderDocId: 'doc-10',
        amountCentavos: 25000,
      },
    ]
  );
  check(
    'legacy IGF-ORD-ORD-DB-0010-MYR2UL remains recognized & unmodified by orderIgfSyncGuard',
    legacyCheck.alreadyCredited === true &&
      legacyCheck.existingRefNumber === 'IGF-ORD-ORD-DB-0010-MYR2UL'
  );

  const normalizedRef = generateNormalizedLedgerRef({
    fundAccountId: 'fund_igf_main',
    transactionType: 'collection',
    date: testDate,
  });
  const normalizedRevRef = generateNormalizedLedgerRef({
    fundAccountId: 'fund_igf_main',
    transactionType: 'reversal',
    date: testDate,
  });
  const normalizedReversedCheck = hasActiveOrderIgfCredit(
    { docId: 'doc-11', orderId: 'ORD-DB-0011' },
    [
      {
        id: 'tx-norm-1',
        refNumber: normalizedRef,
        fundAccountId: 'fund_igf_main',
        transactionType: 'collection',
        source: 'MERCHANDISE_ORDER',
        status: 'posted',
        orderId: 'ORD-DB-0011',
        orderDocId: 'doc-11',
        amountCentavos: 35000,
      },
      {
        id: 'tx-norm-rev-1',
        refNumber: normalizedRevRef,
        reversalOfTransactionId: normalizedRef,
        fundAccountId: 'fund_igf_main',
        transactionType: 'reversal',
        source: 'MERCHANDISE_ORDER_REVERSAL',
        status: 'posted',
        orderId: 'ORD-DB-0011',
        orderDocId: 'doc-11',
        amountCentavos: 35000,
      },
    ]
  );
  check(
    'normalized IGF-IN + IGF-REV pair cleanly nets out in orderIgfSyncGuard',
    normalizedReversedCheck.alreadyCredited === false &&
      normalizedReversedCheck.netActiveCredits === 0
  );
}

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
console.log('All ledger reference normalization checks passed.');
