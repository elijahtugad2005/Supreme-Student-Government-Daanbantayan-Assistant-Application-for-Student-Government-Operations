/**
 * TDD & Diagnosing-Bugs Regression Suite for Order Section Bugs:
 *  1. Pull from Google Sheets duplicates already-existing orders instead of comparing
 *  2. Two-Way Reconcile duplicates orders in App & Sheet instead of comparing
 *  3. Bulk Delete / Order Operations / Duplicate Syncs double IGF revenue (ghost +₱500)
 *  4. Deleting an Order (or Bulk Delete) wipes/reverses Finance IGF ledger entries & selects global orders
 *
 *   node scripts/order-sync-igf-bugs-tdd.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createCentralizedOrderSheetOrchestrator,
  COMMERCE_HUB_ORDER_TEMPLATE_COLUMNS,
} from '../src/components/Data/centralizedOrderSheetOrchestrator.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

let failed = 0;
const results = [];
const check = (label, ok, detail) => {
  if (ok) results.push(`ok   ${label}`);
  else {
    failed += 1;
    results.push(`FAIL ${label}${detail ? `\n     ${detail}` : ''}`);
  }
};

function createFakeEnvironment({ initialSettings = null, initialOrders = [] } = {}) {
  let settingsDoc = initialSettings ? structuredClone(initialSettings) : null;
  const orders = initialOrders.map((o) => structuredClone(o));
  const auditEntries = [];
  const sheetsStore = new Map();

  const settingsRepo = {
    get: async () => (settingsDoc ? structuredClone(settingsDoc) : null),
    save: async (nextDoc) => {
      settingsDoc = structuredClone(nextDoc);
      return structuredClone(settingsDoc);
    },
  };

  const ordersRepo = {
    listAll: async () => orders.map((o) => structuredClone(o)),
    upsertBatch: async (items) => {
      let created = 0;
      let updated = 0;
      for (const item of items) {
        const idx = orders.findIndex(
          (o) =>
            (item.docId && o.docId === item.docId) ||
            (o.orderId && item.orderId && o.orderId.toUpperCase() === item.orderId.toUpperCase())
        );
        if (idx >= 0) {
          orders[idx] = { ...orders[idx], ...structuredClone(item) };
          updated += 1;
        } else {
          orders.push({ docId: `doc-${orders.length + 1}`, ...structuredClone(item) });
          created += 1;
        }
      }
      return { created, updated };
    },
  };

  const auditLogger = {
    log: async (entry) => {
      auditEntries.push(entry);
    },
  };

  const sheetsGateway = {
    createSpreadsheet: async ({ title, headers, rows = [], validations = {} }) => {
      const spreadsheetId = `sheet-${sheetsStore.size + 1}`;
      const sheetTitle = 'Commerce Hub Orders';
      sheetsStore.set(spreadsheetId, {
        spreadsheetId,
        spreadsheetTitle: title,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
        tabs: [
          {
            sheetId: 0,
            sheetTitle,
            headers: [...headers],
            rows: rows.map((r) => [...r]),
            validations: structuredClone(validations),
          },
        ],
      });
      return structuredClone(sheetsStore.get(spreadsheetId));
    },
    getSpreadsheetMetadata: async (spreadsheetId) => {
      const found = sheetsStore.get(spreadsheetId);
      if (!found) {
        const err = new Error('Spreadsheet not found');
        err.status = 404;
        throw err;
      }
      return {
        spreadsheetId: found.spreadsheetId,
        spreadsheetTitle: found.spreadsheetTitle,
        spreadsheetUrl: found.spreadsheetUrl,
        tabs: found.tabs.map((t) => ({ sheetId: t.sheetId, sheetTitle: t.sheetTitle })),
      };
    },
    readTabValues: async (spreadsheetId, sheetTitle) => {
      const found = sheetsStore.get(spreadsheetId);
      const tab = found?.tabs.find((t) => t.sheetTitle === sheetTitle);
      if (!tab) throw new Error(`Tab "${sheetTitle}" not found`);
      return {
        headers: [...tab.headers],
        rows: tab.rows.map((r) => [...r]),
      };
    },
    initializeTemplateOnTab: async ({ spreadsheetId, sheetId, sheetTitle, headers, validations }) => {
      const found = sheetsStore.get(spreadsheetId);
      const tab = found?.tabs.find((t) => t.sheetTitle === sheetTitle || t.sheetId === sheetId);
      if (!tab) throw new Error(`Tab "${sheetTitle}" not found`);
      tab.headers = [...headers];
      tab.validations = structuredClone(validations);
      return structuredClone(tab);
    },
    writeTabUpdates: async ({ spreadsheetId, sheetTitle, rowUpdates = [], appendRows = [] }) => {
      const found = sheetsStore.get(spreadsheetId);
      const tab = found?.tabs.find((t) => t.sheetTitle === sheetTitle);
      if (!tab) throw new Error(`Tab "${sheetTitle}" not found`);
      for (const { rowIndex, values } of rowUpdates) {
        tab.rows[rowIndex] = [...values];
      }
      for (const rowValues of appendRows) {
        tab.rows.push([...rowValues]);
      }
      return { updatedRows: rowUpdates.length, appendedRows: appendRows.length };
    },
  };

  return {
    settingsRepo,
    ordersRepo,
    auditLogger,
    sheetsGateway,
    sheetsStore,
    auditEntries,
    getSettingsState: () => settingsDoc,
    getOrdersState: () => orders,
  };
}

const stdHeaders = COMMERCE_HUB_ORDER_TEMPLATE_COLUMNS.map((c) => c.header);
const stdMappings = Object.fromEntries(
  COMMERCE_HUB_ORDER_TEMPLATE_COLUMNS.map((c) => [c.fieldPath, c.header])
);

const secActor = {
  uid: 'sec-bug-test',
  role: 'secretary',
  name: 'Sec Tester',
  email: 'sec@ctu.edu.ph',
};

console.log('=== Bug 1: Pull from Google Sheets Comparison & Anti-Duplication ===');
{
  // 1A: Existing Commerce Hub order (no sheetSourceKey) + Sheet row with non-standard/blank ID ("Order 01")
  const env1A = createFakeEnvironment({
    initialSettings: {
      spreadsheetId: 'sheet-bug-1a',
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-1a/edit',
      spreadsheetTitle: 'Uniform Orders',
      sheetId: 0,
      sheetTitle: 'Commerce Hub Orders',
      isStandardTemplate: true,
      columnMappings: stdMappings,
    },
    initialOrders: [
      {
        docId: 'doc-uniform-1',
        orderId: 'ORD-DB-0001',
        orderStatus: 'Claimed',
        claimed: true,
        igfSynced: true,
        dateOrdered: '2026-11-01T08:00:00.000Z',
        customerInfo: {
          fullName: 'Juan Dela Cruz',
          email: 'juan@ctu.edu.ph',
          phoneNumber: '09171234567',
          schoolID: '1324567',
          bachelorDegree: 'BSIT',
          section: '3A',
        },
        productInfo: {
          productName: 'Uniform',
          size: 'M',
          color: 'White',
          quantity: 1,
          pricePerUnit: 500,
          totalPrice: 500,
        },
        paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
      },
    ],
  });

  env1A.sheetsStore.set('sheet-bug-1a', {
    spreadsheetId: 'sheet-bug-1a',
    spreadsheetTitle: 'Uniform Orders',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-1a/edit',
    tabs: [
      {
        sheetId: 0,
        sheetTitle: 'Commerce Hub Orders',
        headers: stdHeaders,
        rows: [
          // Already exists in Commerce Hub, typed with non-standard ID "Order 01"
          ['Order 01', 'Juan Dela Cruz', 'juan@ctu.edu.ph', '09171234567', '1324567', 'BSIT', '3A', 'Uniform', 'M', 'White', '1', '500', '500', 'Pending', 'Cash', '', '', '2026-11-01'],
          // Brand-new row
          ['', 'Maria Santos', 'maria@ctu.edu.ph', '09179998888', '1329999', 'BSHM', '2A', 'Lanyard', 'Regular', 'Maroon', '2', '100', '200', 'Pending', 'Cash', '', '', '2026-11-02'],
        ],
        validations: {},
      },
    ],
  });

  const orch1A = createCentralizedOrderSheetOrchestrator({ actorUser: secActor, ...env1A });
  const preview1A = await orch1A.previewPullFromSheet();
  await orch1A.commitPullFromSheet(preview1A);
  const ordersAfter1A = env1A.getOrdersState();

  check(
    '1A: Pull compares existing App orders by content and does NOT duplicate Juan Dela Cruz Uniform (₱500) when sheet has non-standard "Order 01"',
    preview1A.toCreate.length === 1 &&
      preview1A.toCreate[0].customerInfo?.fullName === 'Maria Santos' &&
      ordersAfter1A.length === 2,
    JSON.stringify({
      toCreate: preview1A.toCreate.map((o) => ({ id: o.orderId, name: o.customerInfo?.fullName })),
      toUpdate: preview1A.toUpdate.map((o) => o.orderId),
      protected: preview1A.protectedConflicts.map((c) => c.orderId),
      totalOrders: ordersAfter1A.length,
    })
  );

  // 1B: Google Form (no Order ID column) where a row is inserted at the TOP shifting row indices!
  const env1B = createFakeEnvironment();
  env1B.sheetsStore.set('sheet-bug-1b', {
    spreadsheetId: 'sheet-bug-1b',
    spreadsheetTitle: 'Shifted Form Responses',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-1b/edit',
    tabs: [
      {
        sheetId: 0,
        sheetTitle: 'Form Responses 1',
        headers: ['Timestamp', 'Student Name', 'Email Address', 'Student ID', 'Merchandise', 'Quantity', 'Total Pay', 'Mode of Payment'],
        rows: [
          ['2026-11-01 09:00', 'Maria Clara', 'maria@ctu.edu.ph', '1300111', 'Uniform', '1', '500', 'Cash'],
          ['2026-11-01 09:10', 'Crisostomo Ibarra', 'ibarra@ctu.edu.ph', '1300222', 'Uniform', '1', '500', 'Cash'],
        ],
        validations: {},
      },
    ],
  });

  const orch1B = createCentralizedOrderSheetOrchestrator({ actorUser: secActor, ...env1B });
  await orch1B.assignExistingSheet({ urlOrId: 'sheet-bug-1b', sheetTitle: 'Form Responses 1' });
  await orch1B.commitPullFromSheet();

  // Insert a new row at the TOP (index 0), shifting Maria Clara -> index 1 and Ibarra -> index 2!
  env1B.sheetsStore.get('sheet-bug-1b').tabs[0].rows.unshift([
    '2026-11-01 08:30',
    'Jose Rizal',
    'rizal@ctu.edu.ph',
    '1300001',
    'Uniform',
    '1',
    '500',
    'Online',
  ]);

  const preview1B = await orch1B.previewPullFromSheet();
  await orch1B.commitPullFromSheet(preview1B);
  const ordersAfter1B = env1B.getOrdersState();

  check(
    '1B: Pull compares shifted/reordered Google Form rows without Order IDs and only creates the 1 newly inserted row',
    preview1B.toCreate.length === 1 &&
      preview1B.toCreate[0].customerInfo?.fullName === 'Jose Rizal' &&
      ordersAfter1B.length === 3,
    JSON.stringify({
      toCreate: preview1B.toCreate.map((o) => o.customerInfo?.fullName),
      totalOrders: ordersAfter1B.length,
    })
  );

  // 1C: Identical unchanged Pending order must be classified as unchanged (NOT toUpdate)
  const env1C = createFakeEnvironment({
    initialSettings: {
      spreadsheetId: 'sheet-bug-1c',
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-1c/edit',
      spreadsheetTitle: 'Unchanged Check',
      sheetId: 0,
      sheetTitle: 'Commerce Hub Orders',
      isStandardTemplate: true,
      columnMappings: stdMappings,
    },
    initialOrders: [
      {
        docId: 'doc-pend-1',
        orderId: 'ORD-DB-0010',
        orderStatus: 'Pending',
        claimed: false,
        igfSynced: false,
        dateOrdered: '2026-11-01',
        customerInfo: {
          fullName: 'Elena Cruz',
          email: 'elena@ctu.edu.ph',
          phoneNumber: '09170001111',
          schoolID: '1310010',
          bachelorDegree: 'BSIT',
          section: '1A',
        },
        productInfo: {
          productName: 'Uniform',
          size: 'S',
          color: 'White',
          quantity: 1,
          pricePerUnit: 500,
          totalPrice: 500,
        },
        paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
      },
    ],
  });

  env1C.sheetsStore.set('sheet-bug-1c', {
    spreadsheetId: 'sheet-bug-1c',
    spreadsheetTitle: 'Unchanged Check',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-1c/edit',
    tabs: [
      {
        sheetId: 0,
        sheetTitle: 'Commerce Hub Orders',
        headers: stdHeaders,
        rows: [
          ['ORD-DB-0010', 'Elena Cruz', 'elena@ctu.edu.ph', '09170001111', '1310010', 'BSIT', '1A', 'Uniform', 'S', 'White', '1', '500', '500', 'Pending', 'Cash', '', 'Pending', '2026-11-01'],
        ],
        validations: {},
      },
    ],
  });

  const orch1C = createCentralizedOrderSheetOrchestrator({ actorUser: secActor, ...env1C });
  const preview1C = await orch1C.previewPullFromSheet();

  check(
    '1C: Pull classifies already-identical Pending order as unchanged (toCreate=0, toUpdate=0, unchanged=1)',
    preview1C.toCreate.length === 0 &&
      preview1C.toUpdate.length === 0 &&
      Array.isArray(preview1C.unchanged) &&
      preview1C.unchanged.length === 1,
    JSON.stringify({
      toCreate: preview1C.toCreate.length,
      toUpdate: preview1C.toUpdate.length,
      unchanged: preview1C.unchanged?.length,
    })
  );
}

console.log('\n=== Bug 2: Two-Way Reconcile Comparison & Zero Duplication on Both Sides ===');
{
  const env2 = createFakeEnvironment({
    initialSettings: {
      spreadsheetId: 'sheet-bug-2',
      spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-2/edit',
      spreadsheetTitle: 'Reconcile Master',
      sheetId: 0,
      sheetTitle: 'Commerce Hub Orders',
      isStandardTemplate: true,
      columnMappings: stdMappings,
    },
    initialOrders: [
      {
        docId: 'doc-rec-1',
        orderId: 'ORD-DB-0001',
        orderStatus: 'Claimed',
        claimed: true,
        igfSynced: true,
        dateOrdered: '2026-11-01',
        customerInfo: { fullName: 'Juan Dela Cruz', email: 'juan@ctu.edu.ph', phoneNumber: '09171234567', schoolID: '1324567', bachelorDegree: 'BSIT', section: '3A' },
        productInfo: { productName: 'Uniform', size: 'M', color: 'White', quantity: 1, pricePerUnit: 500, totalPrice: 500 },
        paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
      },
      {
        docId: 'doc-rec-2',
        orderId: 'ORD-DB-0002',
        orderStatus: 'Pending',
        claimed: false,
        igfSynced: false,
        dateOrdered: '2026-11-02',
        customerInfo: { fullName: 'Pedro Penduko', email: 'pedro@ctu.edu.ph', phoneNumber: '09172223333', schoolID: '1324568', bachelorDegree: 'BSED', section: '2B' },
        productInfo: { productName: 'Lanyard', size: 'Regular', color: 'Maroon', quantity: 1, pricePerUnit: 100, totalPrice: 100 },
        paymentInfo: { paymentMethod: 'Cash', referenceNumber: '' },
      },
    ],
  });

  env2.sheetsStore.set('sheet-bug-2', {
    spreadsheetId: 'sheet-bug-2',
    spreadsheetTitle: 'Reconcile Master',
    spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/sheet-bug-2/edit',
    tabs: [
      {
        sheetId: 0,
        sheetTitle: 'Commerce Hub Orders',
        headers: stdHeaders,
        rows: [
          // Same Juan Dela Cruz order already in App, but sheet has blank Order ID!
          ['', 'Juan Dela Cruz', 'juan@ctu.edu.ph', '09171234567', '1324567', 'BSIT', '3A', 'Uniform', 'M', 'White', '1', '500', '500', 'Pending', 'Cash', '', '', '2026-11-01'],
          // Brand-new sheet-only order
          ['', 'Liza Soberano', 'liza@ctu.edu.ph', '09175556666', '1324569', 'BSHM', '1A', 'CTU Pin', 'N/A', 'Gold', '1', '75', '75', 'Pending', 'Cash', '', '', '2026-11-03'],
        ],
        validations: {},
      },
    ],
  });

  const orch2 = createCentralizedOrderSheetOrchestrator({ actorUser: secActor, ...env2 });
  const rec1 = await orch2.reconcileTwoWay();
  const appAfterRec1 = env2.getOrdersState();
  const sheetAfterRec1 = env2.sheetsStore.get('sheet-bug-2').tabs[0].rows;

  check(
    '2A: Two-Way Reconcile matches existing App order without blank-ID duplication -> exact union of 3 in App AND 3 in Sheet',
    appAfterRec1.length === 3 &&
      sheetAfterRec1.length === 3 &&
      rec1.createdInApp === 1 &&
      rec1.appendedToSheet === 1 &&
      sheetAfterRec1[0][0] === 'ORD-DB-0001' &&
      sheetAfterRec1[0][13] === 'Claimed' &&
      sheetAfterRec1[0][16] === 'IGF Synced',
    JSON.stringify({ rec1, appCount: appAfterRec1.length, sheetCount: sheetAfterRec1.length, row0: sheetAfterRec1[0] })
  );

  // Second consecutive Two-Way Reconcile must be a pure no-op (0 created, 0 appended)
  const rec2 = await orch2.reconcileTwoWay();
  check(
    '2B: Running Two-Way Reconcile again is idempotent (0 created, 0 updated in App, 0 appended to Sheet)',
    rec2.createdInApp === 0 &&
      rec2.updatedInApp === 0 &&
      rec2.appendedToSheet === 0 &&
      env2.getOrdersState().length === 3 &&
      env2.sheetsStore.get('sheet-bug-2').tabs[0].rows.length === 3,
    JSON.stringify({ rec2, appCount: env2.getOrdersState().length, sheetCount: env2.sheetsStore.get('sheet-bug-2').tabs[0].rows.length })
  );
}

console.log('\n=== Bug 3: Prevent Ghost Double +₱500 IGF Credit & Batch Sync Guard ===');
{
  let guardModule = null;
  try {
    guardModule = await import('../src/utils/orderIgfSyncGuard.js');
  } catch {
    guardModule = null;
  }

  check(
    '3A: Dedicated orderIgfSyncGuard module exists for ledger-level IGF duplicate protection',
    Boolean(
      guardModule &&
        typeof guardModule.hasActiveOrderIgfCredit === 'function' &&
        typeof guardModule.filterEligibleOrdersForIgfBatch === 'function' &&
        typeof guardModule.computeNextSelectedOrderIds === 'function'
    ),
    guardModule ? Object.keys(guardModule).join(', ') : 'src/utils/orderIgfSyncGuard.js not found yet'
  );

  if (guardModule) {
    const existingLedgerTxs = [
      {
        id: 'tx-1',
        refNumber: 'IGF-ORD-ORD-DB-0001-UNIF01',
        source: 'MERCHANDISE_ORDER',
        transactionType: 'collection',
        status: 'posted',
        orderId: 'ORD-DB-0001',
        orderDocId: 'doc-uniform-1',
        amountCentavos: 50000,
      },
    ];

    const duplicateCreditCheck = guardModule.hasActiveOrderIgfCredit(
      { docId: 'doc-uniform-1', orderId: 'ORD-DB-0001', igfSynced: false },
      existingLedgerTxs
    );

    check(
      '3B: Detects active unreversed ₱500 IGF ledger credit for Order 01 Uniform even if order.igfSynced was reset to false (blocks ghost +₱500)',
      duplicateCreditCheck.alreadyCredited === true &&
        duplicateCreditCheck.existingRefNumber === 'IGF-ORD-ORD-DB-0001-UNIF01',
      JSON.stringify(duplicateCreditCheck)
    );

    const reversedLedgerTxs = [
      ...existingLedgerTxs,
      {
        id: 'tx-2',
        refNumber: 'REV-IGF-ORD-DB-0001-UNIF01',
        source: 'MERCHANDISE_ORDER_REVERSAL',
        transactionType: 'reversal',
        status: 'posted',
        orderId: 'ORD-DB-0001',
        orderDocId: 'doc-uniform-1',
        amountCentavos: 50000,
      },
    ];
    const afterReversalCheck = guardModule.hasActiveOrderIgfCredit(
      { docId: 'doc-uniform-1', orderId: 'ORD-DB-0001', igfSynced: false },
      reversedLedgerTxs
    );

    check(
      '3C: Allows legitimate re-crediting only when prior IGF credit was explicitly reversed (net active credits == 0)',
      afterReversalCheck.alreadyCredited === false,
      JSON.stringify(afterReversalCheck)
    );

    const batchCandidates = [
      // Duplicate doc with same orderId as already-credited order
      { docId: 'doc-uniform-1', orderId: 'ORD-DB-0001', orderStatus: 'Claimed', claimed: true, igfSynced: false, productInfo: { productName: 'Uniform', quantity: 1, totalPrice: 500 }, customerInfo: { fullName: 'Juan Dela Cruz' } },
      { docId: 'doc-uniform-1-dup', orderId: 'ORD-DB-0001', orderStatus: 'Claimed', claimed: true, igfSynced: false, productInfo: { productName: 'Uniform', quantity: 1, totalPrice: 500 }, customerInfo: { fullName: 'Juan Dela Cruz' } },
      // Returned order (must NEVER be batch-synced)
      { docId: 'doc-ret', orderId: 'ORD-DB-0002', orderStatus: 'Returned', claimed: true, igfSynced: false, productInfo: { productName: 'Uniform', quantity: 1, totalPrice: 500 }, customerInfo: { fullName: 'Bad Item' } },
      // Legitimate new Online Paid order
      { docId: 'doc-new-3', orderId: 'ORD-DB-0003', orderStatus: 'Online Paid', claimed: false, igfSynced: false, productInfo: { productName: 'Lanyard', quantity: 1, totalPrice: 100 }, customerInfo: { fullName: 'New Buyer' } },
    ];

    const filteredBatch = guardModule.filterEligibleOrdersForIgfBatch(batchCandidates, existingLedgerTxs);
    check(
      '3D: Batch IGF sync filters out already-credited Order 01, duplicates, and Returned orders, keeping only legitimate unsynced Online Paid/Claimed orders',
      filteredBatch.length === 1 && filteredBatch[0].orderId === 'ORD-DB-0003',
      JSON.stringify(filteredBatch.map((o) => ({ docId: o.docId, orderId: o.orderId })))
    );

    // Scoped page selection check
    const pageOrders = [{ docId: 'p1-a' }, { docId: 'p1-b' }];
    const nextSelected = guardModule.computeNextSelectedOrderIds({
      checked: true,
      paginatedOrders: pageOrders,
      prevSelected: ['p2-x'],
    });
    const nextUnselected = guardModule.computeNextSelectedOrderIds({
      checked: false,
      paginatedOrders: pageOrders,
      prevSelected: ['p1-a', 'p1-b', 'p2-x'],
    });
    check(
      '3E: Select-all checkbox only toggles orders on the current visible page (never secretly selects global DB orders)',
      nextSelected.includes('p1-a') &&
        nextSelected.includes('p1-b') &&
        nextSelected.length === 3 &&
        !nextUnselected.includes('p1-a') &&
        !nextUnselected.includes('p1-b') &&
        nextUnselected.includes('p2-x'),
      JSON.stringify({ nextSelected, nextUnselected })
    );
  }
}

console.log('\n=== Bug 4: Deleting / Bulk Deleting Orders Preserves Finance IGF ===');
{
  const orderMgmtSrc = fs.readFileSync(
    path.join(ROOT, 'src/components/Data/OrderManagement.jsx'),
    'utf8'
  );
  const financeSvcSrc = fs.readFileSync(
    path.join(ROOT, 'src/services/financeService.js'),
    'utf8'
  );

  // Extract handleBulkDelete body
  const bulkDeleteMatch = orderMgmtSrc.match(
    /const handleBulkDelete = async \(\) => \{[\s\S]*?\n  \};/
  );
  const singleDeleteMatch = orderMgmtSrc.match(
    /const handleDeleteOrder = async \([\s\S]*?\n  \};/
  );
  const toggleSelectAllMatch = orderMgmtSrc.match(
    /const toggleSelectAll = \(e\) => \{[\s\S]*?\n  \};/
  );

  check(
    '4A: handleBulkDelete does NOT reverse/wipe Finance IGF ledger entries on order deletion',
    Boolean(bulkDeleteMatch) && !bulkDeleteMatch[0].includes('reverseOrderRevenueFromIGF'),
    bulkDeleteMatch ? 'Found reverseOrderRevenueFromIGF inside handleBulkDelete!' : 'handleBulkDelete not found'
  );

  check(
    '4B: handleDeleteOrder does NOT reverse/wipe Finance IGF ledger entries on single order deletion',
    Boolean(singleDeleteMatch) && !singleDeleteMatch[0].includes('reverseOrderRevenueFromIGF'),
    singleDeleteMatch ? 'Found reverseOrderRevenueFromIGF inside handleDeleteOrder!' : 'handleDeleteOrder not found'
  );

  check(
    '4C: toggleSelectAll scopes selection to paginatedOrders (never global orders.map)',
    Boolean(toggleSelectAllMatch) &&
      !toggleSelectAllMatch[0].includes('orders.map(') &&
      toggleSelectAllMatch[0].includes('paginatedOrders'),
    toggleSelectAllMatch ? toggleSelectAllMatch[0] : 'toggleSelectAll not found'
  );

  check(
    '4D: financeService.syncOrderRevenueToIGF checks ledger transactions via hasActiveOrderIgfCredit before posting',
    financeSvcSrc.includes('hasActiveOrderIgfCredit'),
    'financeService.js does not guard syncOrderRevenueToIGF with hasActiveOrderIgfCredit yet'
  );
}

console.log('\n' + results.join('\n'));
console.log(
  failed === 0
    ? '\nAll Order Sync & IGF Bug Regression Checks PASSED.'
    : `\n${failed} CHECK(S) FAILED (expected RED before fixes)`
);
process.exit(failed === 0 ? 0 : 1);
