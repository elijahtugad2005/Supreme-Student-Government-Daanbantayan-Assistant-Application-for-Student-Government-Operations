/**
 * Pure, deterministic guards for Commerce Hub Order -> Finance IGF ledger synchronization
 * and scoped table selection.
 *
 * Guarantees:
 *  1. An order that already has an active, unreversed MERCHANDISE_ORDER credit in the
 *     Finance ledger can NEVER be credited a second time (eliminates ghost +₱500 doubles).
 *  2. Batch IGF sync deduplicates by docId and normalized orderId, excludes Cancelled/Returned
 *     orders, and includes all settled statuses (Claimed, Completed, Paid, Online Paid).
 *  3. Header select-all strictly scopes to the currently visible paginated rows.
 */

export function normalizeOrderStatusForIgf(status) {
  if (typeof status !== 'string') return '';
  return status.trim().toUpperCase();
}

export function isOrderSettledForIgf(order) {
  if (!order || typeof order !== 'object') return false;
  const statusUpper = normalizeOrderStatusForIgf(order.orderStatus);
  if (statusUpper === 'CANCELLED' || statusUpper === 'RETURNED') {
    return false;
  }
  return (
    Boolean(order.claimed) ||
    statusUpper === 'CLAIMED' ||
    statusUpper === 'COMPLETED' ||
    statusUpper === 'PAID' ||
    statusUpper === 'ONLINE PAID'
  );
}

/**
 * Inspects existing Finance ledger transactions to determine whether the given order
 * already has an active (unreversed) MERCHANDISE_ORDER collection posted to IGF.
 */
export function hasActiveOrderIgfCredit(order, ledgerTransactions = []) {
  if (!order || !Array.isArray(ledgerTransactions) || ledgerTransactions.length === 0) {
    return {
      alreadyCredited: false,
      netActiveCredits: 0,
      existingRefNumber: null,
      existingAmountCentavos: 0,
    };
  }

  const targetDocId = String(order.docId || order.id || '').trim();
  const targetOrderId = String(order.orderId || '').trim().toUpperCase();
  if (!targetDocId && !targetOrderId) {
    return {
      alreadyCredited: false,
      netActiveCredits: 0,
      existingRefNumber: null,
      existingAmountCentavos: 0,
    };
  }

  const matchesOrder = (tx) => {
    if (!tx) return false;
    const txDocId = String(tx.orderDocId || '').trim();
    const txOrderId = String(tx.orderId || '').trim().toUpperCase();
    if (targetDocId && txDocId && txDocId === targetDocId) return true;
    if (targetOrderId && txOrderId && txOrderId === targetOrderId) return true;
    return false;
  };

  // Track explicitly reversed original transaction IDs / refNumbers
  const reversedOriginalKeys = new Set();
  for (const tx of ledgerTransactions) {
    if (!tx) continue;
    const statusLower = String(tx.status || '').trim().toLowerCase();
    if (statusLower === 'reversed') {
      if (tx.id) reversedOriginalKeys.add(String(tx.id));
      if (tx.refNumber) reversedOriginalKeys.add(String(tx.refNumber));
    }
  }

  let postedCredits = 0;
  let postedUnlinkedReversals = 0;
  let latestCreditTx = null;

  for (const tx of ledgerTransactions) {
    if (!matchesOrder(tx)) continue;
    const statusLower = String(tx.status || '').trim().toLowerCase();
    if (statusLower !== 'posted') continue;

    const source = String(tx.source || '').trim().toUpperCase();
    const txType = String(tx.transactionType || '').trim().toLowerCase();

    if (source === 'MERCHANDISE_ORDER' || (txType === 'collection' && source.includes('MERCHANDISE'))) {
      postedCredits += 1;
      latestCreditTx = tx;
    } else if (source === 'MERCHANDISE_ORDER_REVERSAL' || txType === 'reversal') {
      const origKey = tx.reversalOfTransactionId ? String(tx.reversalOfTransactionId) : '';
      // If original was already excluded by status='reversed', don't double-count the reversal
      if (!origKey || !reversedOriginalKeys.has(origKey)) {
        postedUnlinkedReversals += 1;
      }
    }
  }

  const netActiveCredits = Math.max(0, postedCredits - postedUnlinkedReversals);
  return {
    alreadyCredited: netActiveCredits > 0,
    netActiveCredits,
    existingRefNumber: netActiveCredits > 0 ? (latestCreditTx?.refNumber || null) : null,
    existingAmountCentavos:
      netActiveCredits > 0 ? Number(latestCreditTx?.amountCentavos || 0) : 0,
  };
}

/**
 * Filters and deduplicates orders eligible for Batch IGF Revenue Sync.
 * Prevents duplicate docs, already-credited orders, Cancelled, and Returned orders
 * from ever being double-credited into fund_igf_main.
 */
export function filterEligibleOrdersForIgfBatch(orders = [], ledgerTransactions = []) {
  if (!Array.isArray(orders) || orders.length === 0) return [];

  const seenDocIds = new Set();
  const seenOrderIds = new Set();
  const eligible = [];

  for (const order of orders) {
    if (!order) continue;
    if (!isOrderSettledForIgf(order)) continue;
    if (order.igfSynced === true && !order.igfReversed) continue;
    if (order.igfTxRef && !order.igfReversed) continue;

    const docId = String(order.docId || order.id || '').trim();
    const orderIdKey = String(order.orderId || '').trim().toUpperCase();

    if (docId && seenDocIds.has(docId)) continue;
    if (orderIdKey && seenOrderIds.has(orderIdKey)) continue;

    const ledgerCheck = hasActiveOrderIgfCredit(order, ledgerTransactions);
    if (ledgerCheck.alreadyCredited) continue;

    if (docId) seenDocIds.add(docId);
    if (orderIdKey) seenOrderIds.add(orderIdKey);
    eligible.push(order);
  }

  return eligible;
}

/**
 * Computes next selected order docIds when toggling the table header "Select all on this page" checkbox.
 * Strictly scopes to the currently visible paginated rows so hidden/other-page orders are never secretly selected.
 */
export function computeNextSelectedOrderIds({
  checked,
  paginatedOrders = [],
  prevSelected = [],
}) {
  const pageIds = (Array.isArray(paginatedOrders) ? paginatedOrders : [])
    .map((o) => o?.docId)
    .filter(Boolean);
  const pageIdSet = new Set(pageIds);
  const current = Array.isArray(prevSelected) ? prevSelected : [];

  if (checked) {
    return Array.from(new Set([...current, ...pageIds]));
  }
  return current.filter((id) => !pageIdSet.has(id));
}
