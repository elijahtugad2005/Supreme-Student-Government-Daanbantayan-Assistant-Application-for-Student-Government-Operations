/**
 * Order Status Transition Module
 * Extracted from OrderManagement.jsx to provide a testable seam for order status updates,
 * stock deduction/restoration, and IGF revenue synchronization.
 */

export function normalizeOrderStatusUpper(status) {
  if (typeof status === 'string') return status.trim().toUpperCase();
  if (typeof status === 'boolean' || typeof status === 'number') {
    return String(status).toUpperCase();
  }
  return '';
}

export function computeOrderStatistics(orders = []) {
  const claimedOrders = orders.filter((o) => {
    const raw = normalizeOrderStatusUpper(o.orderStatus);
    return Boolean(o.claimed) || raw === 'CLAIMED' || raw === 'COMPLETED';
  });
  const onlinePaidOrders = orders.filter((o) => {
    const raw = normalizeOrderStatusUpper(o.orderStatus);
    return !o.claimed && raw !== 'CLAIMED' && raw !== 'COMPLETED' && (raw === 'ONLINE PAID' || raw === 'PAID');
  });
  const pendingOrders = orders.filter((o) => {
    const raw = normalizeOrderStatusUpper(o.orderStatus);
    return (
      !o.claimed &&
      raw !== 'CLAIMED' &&
      raw !== 'COMPLETED' &&
      (raw === 'PENDING' || raw === 'UNCLAIMED' || !raw)
    );
  });
  const returnedOrders = orders.filter((o) => {
    const raw = normalizeOrderStatusUpper(o.orderStatus);
    return raw === 'RETURNED';
  });
  const unclaimedOrders = orders.filter((o) => {
    const raw = normalizeOrderStatusUpper(o.orderStatus);
    return (
      !o.claimed &&
      raw !== 'CLAIMED' &&
      raw !== 'COMPLETED' &&
      raw !== 'CANCELLED' &&
      raw !== 'RETURNED'
    );
  });

  const claimedRevenue = claimedOrders.reduce(
    (sum, order) => sum + (Number(order.productInfo?.totalPrice) || 0),
    0
  );
  const onlinePaidRevenue = onlinePaidOrders.reduce(
    (sum, order) => sum + (Number(order.productInfo?.totalPrice) || 0),
    0
  );
  const totalRevenue = claimedRevenue + onlinePaidRevenue;

  return {
    total: orders.length,
    claimed: claimedOrders.length,
    onlinePaid: onlinePaidOrders.length,
    pending: pendingOrders.length,
    returned: returnedOrders.length,
    unclaimed: unclaimedOrders.length,
    totalRevenue,
  };
}

/**
 * Extracts distinct, case-insensitively grouped product filter options from orders,
 * sorted alphabetically with order counts.
 */
export function extractOrderProductOptions(orders = []) {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const byKey = new Map();

  for (const order of orders) {
    if (!order || typeof order !== 'object') continue;
    const rawName = String(order.productInfo?.productName ?? order.productName ?? '').trim();
    if (!rawName || rawName.toUpperCase() === 'N/A') continue;
    const key = rawName.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      byKey.set(key, { key, label: rawName, count: 1 });
    }
  }

  return Array.from(byKey.values()).sort((a, b) => a.label.localeCompare(b.label));
}

/**
 * Filters orders by status, payment method, product, and multi-field search query
 * (Order ID, student name/email/school ID, product name/size/color, payment reference).
 */
export function filterOrdersList(
  orders = [],
  { statusFilter = 'All', paymentFilter = 'All', productFilter = 'All', searchQuery = '' } = {}
) {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  let result = orders;

  if (statusFilter && statusFilter !== 'All') {
    result = result.filter((order) => {
      const rawStatus = normalizeOrderStatusUpper(order.orderStatus);
      const isClaimed = order.claimed === true || rawStatus === 'CLAIMED' || rawStatus === 'COMPLETED';
      const isOnlinePaid = !isClaimed && (rawStatus === 'ONLINE PAID' || rawStatus === 'PAID');
      const isReturned = rawStatus === 'RETURNED';
      const isCancelled = rawStatus === 'CANCELLED';
      const isPending = !isClaimed && !isOnlinePaid && !isReturned && !isCancelled;

      if (statusFilter === 'Claimed') return isClaimed;
      if (statusFilter === 'Completed') return rawStatus === 'COMPLETED' || isClaimed;
      if (statusFilter === 'Online Paid' || statusFilter === 'Paid') return isOnlinePaid;
      if (statusFilter === 'Pending') return isPending;
      if (statusFilter === 'Returned') return isReturned;
      if (statusFilter === 'Cancelled') return isCancelled;
      if (statusFilter === 'Unclaimed') return !isClaimed && !isCancelled && !isReturned;
      return String(order.orderStatus ?? '') === statusFilter;
    });
  }

  if (paymentFilter && paymentFilter !== 'All') {
    result = result.filter((order) => order.paymentInfo?.paymentMethod === paymentFilter);
  }

  if (productFilter && productFilter !== 'All') {
    const targetProductKey = String(productFilter).trim().toLowerCase();
    result = result.filter((order) => {
      const orderProd = String(order.productInfo?.productName ?? order.productName ?? '')
        .trim()
        .toLowerCase();
      return orderProd === targetProductKey;
    });
  }

  const trimmedQuery = String(searchQuery ?? '').trim().toLowerCase();
  if (trimmedQuery) {
    result = result.filter((order) =>
      String(order.orderId ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.customerInfo?.fullName ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.customerInfo?.email ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.customerInfo?.schoolID ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.productInfo?.productName ?? order.productName ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.productInfo?.size ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.productInfo?.color ?? '').toLowerCase().includes(trimmedQuery) ||
      String(order.paymentInfo?.referenceNumber ?? '').toLowerCase().includes(trimmedQuery)
    );
  }

  return result;
}

export async function executeOrderStatusUpdate({ docId, newStatus, order, deps }) {
  const {
    currentUser,
    userName,
    showToast,
    syncOrderStockDeduction,
    auditService,
    financeService,
    updateOrderDoc,
  } = deps;

  showToast(`Updating order ${order.orderId}...`, 'info');

  try {
    const oldStatus = order.orderStatus;
    const isClaimAction = newStatus === 'Claimed' || newStatus === 'Completed';
    const isOnlinePaid = newStatus === 'Online Paid' || newStatus === 'Paid';
    const wasOnlinePaid =
      oldStatus === 'Online Paid' ||
      oldStatus === 'Paid';
    const isServerReserved = Boolean(order.stockReserved);
    const wasClaimAction =
      oldStatus === 'Claimed' ||
      oldStatus === 'Completed' ||
      Boolean(order.claimed) ||
      (!isServerReserved && Boolean(order.stockClaimDeducted));
    const isReturned = newStatus === 'Returned';
    const isPending = newStatus === 'Pending';
    const isCancelled = newStatus === 'Cancelled';

    // 1. Stock handling:
    // When Claimed/Completed: deduct stock unless already deducted or atomically reserved at checkout
    if (isClaimAction && !order.stockClaimDeducted) {
      await syncOrderStockDeduction({ order, deduct: true });
    }

    // When Cancelled: always restore deducted/reserved stock.
    // When moved to Pending or Online Paid from a legacy claimed state: restore stock.
    // Server-reserved orders keep their reservation across Pending <-> Online Paid <-> Claimed.
    const shouldRestoreStock =
      Boolean(order.stockClaimDeducted) &&
      (isCancelled ||
        (!isServerReserved && (isPending || (isOnlinePaid && wasClaimAction))));
    if (shouldRestoreStock) {
      await syncOrderStockDeduction({ order, deduct: false });
    }

    // When Returned (defective/bad product):
    // Do NOT return bad/defective items into sellable inventory. Log an audit trail entry for quarantine.
    if (isReturned) {
      const performer =
        userName ||
        currentUser?.displayName ||
        currentUser?.email ||
        'Commerce Hub Officer';
      await auditService.logInventoryUpdate(
        performer,
        order.productInfo?.productName || 'Merchandise Item',
        `Order #${order.orderId} returned (bad product): quarantined defective item (revenue reversed from IGF)`
      );
    }

    // 2. IGF Revenue Integration:
    // When Claimed/Completed or Online Paid: proceeds must be recorded into IGF Ledger
    // CRITICAL PRE-EMPTION: If an order was Online Paid or already has an active IGF sync record,
    // completing/claiming it ONLY deducts stock — IGF is NOT re-credited so it won't have duplicate records.
    const isAlreadyInIGF = order.igfSynced === true && !order.igfReversed;
    let igfSynced = order.igfSynced || (isClaimAction && wasOnlinePaid);
    if (
      ((isClaimAction && !wasOnlinePaid) || isOnlinePaid) &&
      !isAlreadyInIGF
    ) {
      try {
        await financeService.syncOrderRevenueToIGF({
          order: { ...order, docId, orderStatus: newStatus },
          user: currentUser,
          notes: `Merchandise order #${order.orderId} status set to ${newStatus}`,
        });
        igfSynced = true;
      } catch (syncErr) {
        console.warn('Auto IGF sync notice:', syncErr);
      }
    }

    // When Cancelled, Pending (Cash on Arrival), or Returned (bad product refund):
    // Reverse proceeds from IGF Ledger if it had synced
    if ((isCancelled || isPending || isReturned) && order.igfSynced) {
      try {
        await financeService.reverseOrderRevenueFromIGF({
          order: { ...order, docId },
          user: currentUser,
          reason: isReturned
            ? `Order #${order.orderId} returned (bad/defective product refund)`
            : `Order #${order.orderId} moved to ${newStatus} by officer`,
        });
        igfSynced = false;
      } catch (revErr) {
        console.warn('Auto IGF reversal notice:', revErr);
      }
    }

    // 3. Update order status in Firestore
    const nowIso = new Date().toISOString();
    const performer =
      userName ||
      currentUser?.displayName ||
      currentUser?.email ||
      'Officer';

    // Defective Returned items are quarantined (NOT restored to sellable inventory),
    // and server-reserved orders keep stockClaimDeducted until Cancelled.
    const nextStockClaimDeducted = isCancelled
      ? false
      : isServerReserved
        ? Boolean(order.stockClaimDeducted || isClaimAction)
        : isClaimAction
          ? true
          : isReturned
            ? Boolean(order.stockClaimDeducted)
            : false;

    await updateOrderDoc(docId, {
      orderStatus: newStatus,
      claimed: isClaimAction,
      claimedAt: isClaimAction ? nowIso : (order.claimedAt || null),
      claimedBy: isClaimAction ? performer : (order.claimedBy || null),
      stockClaimDeducted: nextStockClaimDeducted,
      igfSynced: igfSynced ?? false,
      returnedAt: isReturned ? nowIso : order.returnedAt || null,
      updatedAt: nowIso,
    });

    const detailMsg = isClaimAction
      ? isAlreadyInIGF || wasOnlinePaid
        ? ' (Completed: stock decreased; IGF already recorded upon online payment)'
        : ' (Paid & Claimed: stock deducted & IGF synced)'
      : isOnlinePaid
        ? ' (Paid Online: proceeds in IGF, awaiting pickup)'
        : isReturned
          ? ' (Returned: defective product logged & IGF refunded)'
          : isPending
            ? ' (Cash on Arrival: awaiting payment on claim)'
            : '';

    showToast(
      `Order #${order.orderId} status updated to ${newStatus}${detailMsg}.`,
      'success'
    );
  } catch (error) {
    console.error('Error updating order status:', error);
    showToast('Error updating order status: ' + error.message, 'error');
  }
}
