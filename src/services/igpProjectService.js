/**
 * igpProjectService.js
 * Headless business logic for Income-Generating Projects (IGP):
 * - Vending Machine Collections
 * - Campus Lockers (15 HM + 15 Education = 30 units at ₱100/mo)
 * - Extensible Future IGP Projects
 * Enforces integer centavos math, audit trail logging, and ledger updates.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  deleteDoc,
  query,
  orderBy,
  runTransaction,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig.js';
import { auditService } from './auditService.js';
import {
  TOP_LEVEL_FUNDS,
  TRANSACTION_TYPES,
  TRANSACTION_STATUSES,
  EXPENSE_PURPOSES,
} from '../utils/financeConstants.js';
import {
  generateNormalizedLedgerRef,
  isNormalizedLedgerRef,
} from '../utils/ledgerRefNormalizer.js';
import { notifyFinanceUpdated } from '../utils/financeLedgerReconciliation.js';

export const IGP_PROJECT_TYPES = {
  VENDING_MACHINE: 'VENDING_MACHINE',
  LOCKER_RENTAL: 'LOCKER_RENTAL',
  FUTURE_IGP: 'FUTURE_IGP',
};

export const LOCKER_BUILDINGS = {
  HM: 'HM Building',
  EDUCATION: 'Education Building',
};

export const LOCKER_STATUSES = {
  AVAILABLE: 'AVAILABLE',
  OCCUPIED: 'OCCUPIED',
  MAINTENANCE: 'MAINTENANCE',
};

export const INITIAL_LOCKER_UNITS = [
  ...Array.from({ length: 15 }, (_, i) => ({
    lockerId: `HM-L${String(i + 1).padStart(2, '0')}`,
    unitNumber: i + 1,
    buildingName: LOCKER_BUILDINGS.HM,
    buildingId: 'bldg-hm',
    status: LOCKER_STATUSES.AVAILABLE,
    monthlyRatePHP: 100,
    currentLease: null,
    history: [],
  })),
  ...Array.from({ length: 15 }, (_, i) => ({
    lockerId: `ED-L${String(i + 1).padStart(2, '0')}`,
    unitNumber: i + 1,
    buildingName: LOCKER_BUILDINGS.EDUCATION,
    buildingId: 'bldg-educ',
    status: LOCKER_STATUSES.AVAILABLE,
    monthlyRatePHP: 100,
    currentLease: null,
    history: [],
  })),
];

function toCentavosSafe(amountPHP) {
  const num = typeof amountPHP === 'number' ? amountPHP : parseFloat(amountPHP);
  if (Number.isNaN(num) || num < 0) return 0;
  return Math.round(num * 100);
}

function calculateExpiryIso(startDateIso, months) {
  const d = startDateIso ? new Date(startDateIso) : new Date();
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  d.setMonth(d.getMonth() + Math.max(1, parseInt(months, 10) || 1));
  return d.toISOString();
}

export function formatCentavosToPHP(centavos) {
  const c = typeof centavos === 'number' ? centavos : parseInt(centavos, 10);
  if (Number.isNaN(c)) return '0.00';
  return (c / 100).toFixed(2);
}

function buildCollectorInfo(actorUser, explicitName = '') {
  const finalName = explicitName?.trim() || actorUser?.name || actorUser?.displayName || 'Authorized Officer';
  return {
    uid: actorUser?.uid || '',
    name: finalName,
    role: actorUser?.role || 'officer',
    email: actorUser?.email || '',
  };
}

function buildLocationInfo(loc) {
  return {
    buildingName: loc?.buildingName || 'Campus Venue',
    buildingId: loc?.buildingId || '',
    specificSpot: loc?.specificSpot || '',
  };
}

function generateIgpRefNumber(_projectType, isReversal = false) {
  return generateNormalizedLedgerRef({
    fundAccountId: 'fund_igp_main',
    fundCategory: TOP_LEVEL_FUNDS.IGP,
    transactionType: isReversal ? TRANSACTION_TYPES.REVERSAL : TRANSACTION_TYPES.COLLECTION,
    isReversal,
  });
}

function buildIgpLedgerMeta({
  collectionId,
  refNumber = '',
  projectType,
  projectName,
  amountCentavos,
  collector,
  description,
  referenceNumber = '',
  isReversal = false,
  reversalOfTransactionId = null,
  reversalReason = '',
}) {
  const finalRefNumber = refNumber || generateIgpRefNumber(projectType, isReversal);

  return {
    collectionId: collectionId || null,
    postToLedger: true,
    isReversal,
    transaction: {
      refNumber: finalRefNumber,
      fundAccountId: 'fund_igp_main',
      fundCategory: TOP_LEVEL_FUNDS.IGP,
      transactionType: isReversal ? TRANSACTION_TYPES.REVERSAL : TRANSACTION_TYPES.COLLECTION,
      expensePurpose: isReversal ? 'Reversal' : EXPENSE_PURPOSES.COLLECTION,
      amountCentavos: Math.abs(amountCentavos),
      payeeOrPayer: collector?.name || 'Authorized Officer',
      description,
      source: isReversal ? 'IGP_COLLECTION_REVERSAL' : 'IGP_COLLECTION',
      igpCollectionId: collectionId || null,
      projectType,
      projectName,
      referenceNumber: referenceNumber || '',
      ...(isReversal
        ? {
            reversalOfTransactionId: reversalOfTransactionId || null,
            reversalReason: reversalReason || 'Administrative Reversal',
          }
        : {}),
      createdById: collector?.uid || 'officer',
      createdBy: collector?.name || 'Authorized Officer',
      status: TRANSACTION_STATUSES.POSTED,
    },
  };
}


export function createIgpProjectService({ db }) {
  if (!db) throw new Error('Database adapter is required for igpProjectService.');

  return {
    async initializeLockerUnitsIfEmpty() {
      const existing = await db.listLockers();
      if (existing.length === 0) {
        for (const unit of INITIAL_LOCKER_UNITS) {
          await db.saveLocker(unit.lockerId, { ...unit, createdAt: new Date().toISOString() });
        }
      }
      return db.listLockers();
    },

    async listLockers() {
      return db.listLockers();
    },

    async listCollections() {
      const collections = await db.listCollections();
      return (collections || []).map((c) => {
        const amountCentavos = typeof c.amountCentavos === 'number' && !isNaN(c.amountCentavos)
          ? c.amountCentavos
          : (typeof c.amountPHP === 'number' && !isNaN(c.amountPHP) ? Math.round(c.amountPHP * 100) : 0);
        const amountPHP = typeof c.amountPHP === 'number' && !isNaN(c.amountPHP)
          ? c.amountPHP
          : (amountCentavos / 100);

        return {
          ...c,
          amountCentavos,
          amountPHP,
        };
      });
    },

    async getLocker(lockerId) {
      return db.getLocker(lockerId);
    },

    async recordVendingCollection(collectionData, actorUser) {
      const amountCentavos = toCentavosSafe(collectionData.amountPHP);
      if (amountCentavos <= 0) {
        throw new Error('Vending collection amount must be greater than zero.');
      }

      const nowIso = new Date().toISOString();
      const ledgerRefNumber = generateIgpRefNumber(IGP_PROJECT_TYPES.VENDING_MACHINE);
      const payload = {
        projectType: IGP_PROJECT_TYPES.VENDING_MACHINE,
        projectName: collectionData.projectName || 'Campus Vending Machine',
        location: buildLocationInfo(collectionData.location),
        amountCentavos,
        amountPHP: amountCentavos / 100,
        collectedBy: buildCollectorInfo(actorUser, collectionData.officerName),
        collectedAt: collectionData.collectedAt || nowIso,
        notes: collectionData.notes || '',
        referenceNumber: collectionData.referenceNumber || '',
        ledgerRefNumber,
        fundSource: 'IGP',
        createdAt: nowIso,
      };

      const saved = await db.addCollection(payload);
      const fundResult = await db.updateIgpFundBalance(
        amountCentavos,
        buildIgpLedgerMeta({
          collectionId: saved?.id,
          refNumber: ledgerRefNumber,
          projectType: IGP_PROJECT_TYPES.VENDING_MACHINE,
          projectName: payload.projectName,
          amountCentavos,
          collector: payload.collectedBy,
          description: `Vending Machine Collection (${payload.location.buildingName}${payload.location.specificSpot ? ` - ${payload.location.specificSpot}` : ''})`,
          referenceNumber: payload.referenceNumber,
        })
      );

      if (typeof db.logAudit === 'function') {
        await db.logAudit({
          actionCode: 'IGP',
          projectType: IGP_PROJECT_TYPES.VENDING_MACHINE,
          module: 'Finance & IGP',
          performedBy: payload.collectedBy.name,
          itemName: `Vending Machine (${payload.location.buildingName})`,
          itemType: 'Vending Collection',
          amountPHP: payload.amountCentavos / 100,
          summary: `Collected ₱${formatCentavosToPHP(payload.amountCentavos)} from Vending Machine (${payload.location.buildingName} - ${payload.location.specificSpot})`,
        });
      }

      return {
        ...saved,
        ...(fundResult?.ledgerTxId
          ? { ledgerTxId: fundResult.ledgerTxId, ledgerRefNumber: fundResult.ledgerRefNumber }
          : {}),
      };
    },

    async rentLockerUnit(lockerId, rentalData, actorUser) {
      const locker = await db.getLocker(lockerId);
      if (!locker) {
        const err = new Error(`Locker ${lockerId} not found.`);
        err.code = 'LOCKER_NOT_FOUND';
        throw err;
      }

      if (locker.status === LOCKER_STATUSES.OCCUPIED) {
        const err = new Error(
          `Locker ${lockerId} is already occupied by ${locker.currentLease?.renterName || 'another student'}.`
        );
        err.code = 'LOCKER_ALREADY_OCCUPIED';
        throw err;
      }

      if (locker.status === LOCKER_STATUSES.MAINTENANCE) {
        const err = new Error(
          `Locker ${lockerId} is currently under maintenance and cannot be rented.`
        );
        err.code = 'LOCKER_IN_MAINTENANCE';
        throw err;
      }

      const months = Math.max(1, parseInt(rentalData.months, 10) || 1);
      const overrideRate = parseFloat(rentalData.monthlyRatePHP);
      const ratePHP = !Number.isNaN(overrideRate) && overrideRate > 0 ? overrideRate : (locker.monthlyRatePHP || 100);
      const totalAmountPHP = Math.round(months * ratePHP * 100) / 100;
      const totalPaidCentavos = toCentavosSafe(totalAmountPHP);

      const nowIso = new Date().toISOString();
      const startDate = rentalData.startDate || nowIso.split('T')[0];
      const expiryDate = calculateExpiryIso(startDate, months);

      const lease = {
        renterName: rentalData.renterName || 'Student Renter',
        studentId: rentalData.studentId || '',
        program: rentalData.program || '',
        phoneNumber: rentalData.phoneNumber || '',
        monthlyRatePHP: ratePHP,
        monthsPaid: months,
        totalPaidCentavos,
        startDate,
        expiryDate,
        recordedBy: rentalData.officerName?.trim() || actorUser?.name || actorUser?.displayName || 'SSG Officer',
        recordedAt: nowIso,
      };

      const updatedLocker = {
        ...locker,
        monthlyRatePHP: ratePHP,
        status: LOCKER_STATUSES.OCCUPIED,
        currentLease: lease,
        updatedAt: nowIso,
      };

      await db.saveLocker(lockerId, updatedLocker);

      // Record financial collection
      const collectorInfo = buildCollectorInfo(actorUser, rentalData.officerName);
      const ledgerRefNumber = generateIgpRefNumber(IGP_PROJECT_TYPES.LOCKER_RENTAL);
      const savedCollection = await db.addCollection({
        projectType: IGP_PROJECT_TYPES.LOCKER_RENTAL,
        projectName: `Locker Rental: ${lockerId}`,
        lockerId,
        buildingName: locker.buildingName,
        buildingId: locker.buildingId,
        amountCentavos: totalPaidCentavos,
        amountPHP: totalPaidCentavos / 100,
        collectedBy: collectorInfo,
        collectedAt: nowIso,
        notes: `Rented ${lockerId} to ${lease.renterName} (${lease.studentId}) for ${months} month(s)`,
        ledgerRefNumber,
        fundSource: 'IGP',
        createdAt: nowIso,
      });

      await db.updateIgpFundBalance(
        totalPaidCentavos,
        buildIgpLedgerMeta({
          collectionId: savedCollection?.id,
          refNumber: ledgerRefNumber,
          projectType: IGP_PROJECT_TYPES.LOCKER_RENTAL,
          projectName: `Locker Rental: ${lockerId}`,
          amountCentavos: totalPaidCentavos,
          collector: collectorInfo,
          description: `Locker Rental: ${lockerId} (${locker.buildingName}) - ${lease.renterName} (${months} mo.)`,
        })
      );

      if (typeof db.logAudit === 'function') {
        await db.logAudit({
          actionCode: 'IGP',
          projectType: IGP_PROJECT_TYPES.LOCKER_RENTAL,
          module: 'Finance & IGP',
          performedBy: lease.recordedBy,
          itemName: `Campus Locker (${lockerId})`,
          itemType: 'Locker Rental',
          amountPHP: totalAmountPHP,
          summary: `Rented Locker ${lockerId} (${locker.buildingName}) to ${lease.renterName} for ₱${totalAmountPHP.toFixed(2)} (${months} mo.)`,
        });
      }

      return updatedLocker;
    },

    async releaseLockerUnit(lockerId, actorUser) {
      const locker = await db.getLocker(lockerId);
      if (!locker) {
        throw new Error(`Locker ${lockerId} not found.`);
      }

      const nowIso = new Date().toISOString();
      const prevHistory = Array.isArray(locker.history) ? [...locker.history] : [];
      if (locker.currentLease) {
        prevHistory.unshift({
          ...locker.currentLease,
          releasedAt: nowIso,
          releasedBy: actorUser?.name || actorUser?.displayName || 'Authorized Officer',
        });
      }

      const updated = {
        ...locker,
        status: LOCKER_STATUSES.AVAILABLE,
        currentLease: null,
        history: prevHistory.slice(0, 10),
        updatedAt: nowIso,
      };

      await db.saveLocker(lockerId, updated);

      if (typeof db.logAudit === 'function') {
        await db.logAudit({
          actionCode: 'IGP',
          projectType: IGP_PROJECT_TYPES.LOCKER_RENTAL,
          module: 'Finance & IGP',
          performedBy: actorUser?.name || actorUser?.displayName || 'Authorized Officer',
          itemName: `Campus Locker (${lockerId})`,
          itemType: 'Locker Vacated',
          summary: `Vacated Locker ${lockerId} (${locker.buildingName}) — unit returned to Available.`,
        });
      }

      return updated;
    },

    async updateLockerRates({ scope = 'ALL', lockerId = '', buildingName = '', monthlyRatePHP }, actorUser) {
      const parsedRate = Math.round((parseFloat(monthlyRatePHP) || 0) * 100) / 100;
      if (parsedRate <= 0) {
        throw new Error('Monthly locker rate must be greater than ₱0.00.');
      }

      const allLockers = await db.listLockers();
      let targets = [];
      if (scope === 'SINGLE' && lockerId) {
        targets = allLockers.filter((l) => l.lockerId === lockerId);
      } else if (scope === 'BUILDING' && buildingName) {
        targets = allLockers.filter((l) => l.buildingName === buildingName);
      } else {
        targets = allLockers;
      }

      if (targets.length === 0) {
        throw new Error('No matching locker units found to update.');
      }

      const nowIso = new Date().toISOString();
      await Promise.all(
        targets.map((locker) =>
          db.saveLocker(locker.lockerId, {
            ...locker,
            monthlyRatePHP: parsedRate,
            updatedAt: nowIso,
          })
        )
      );

      if (typeof db.logAudit === 'function') {
        const targetLabel =
          scope === 'SINGLE'
            ? `Locker ${lockerId}`
            : scope === 'BUILDING'
            ? buildingName
            : 'All 30 Campus Lockers';
        await db.logAudit({
          actionCode: 'IGP',
          projectType: IGP_PROJECT_TYPES.LOCKER_RENTAL,
          module: 'Finance & IGP',
          performedBy: actorUser?.name || actorUser?.displayName || 'Authorized Officer',
          itemName: targetLabel,
          itemType: 'Locker Price Update',
          amountPHP: parsedRate,
          summary: `Updated monthly rental rate for ${targetLabel} (${targets.length} unit${targets.length > 1 ? 's' : ''}) to ₱${parsedRate.toFixed(2)}/month.`,
        });
      }

      return { updatedCount: targets.length, monthlyRatePHP: parsedRate };
    },

    async recordCustomIgpRevenue(projectData, actorUser) {
      const amountCentavos = toCentavosSafe(projectData.amountPHP);
      if (amountCentavos <= 0) {
        throw new Error('Custom IGP project revenue amount must be greater than zero.');
      }

      const nowIso = new Date().toISOString();
      const ledgerRefNumber = generateIgpRefNumber(IGP_PROJECT_TYPES.FUTURE_IGP);
      const payload = {
        projectType: IGP_PROJECT_TYPES.FUTURE_IGP,
        projectName: projectData.projectName || 'Future IGP Initiative',
        location: buildLocationInfo(projectData.location),
        amountCentavos,
        amountPHP: amountCentavos / 100,
        collectedBy: buildCollectorInfo(actorUser, projectData.officerName),
        collectedAt: projectData.collectedAt || nowIso,
        notes: projectData.notes || '',
        referenceNumber: projectData.referenceNumber || '',
        ledgerRefNumber,
        fundSource: 'IGP',
        createdAt: nowIso,
      };

      const saved = await db.addCollection(payload);
      const fundResult = await db.updateIgpFundBalance(
        amountCentavos,
        buildIgpLedgerMeta({
          collectionId: saved?.id,
          refNumber: ledgerRefNumber,
          projectType: IGP_PROJECT_TYPES.FUTURE_IGP,
          projectName: payload.projectName,
          amountCentavos,
          collector: payload.collectedBy,
          description: `Custom IGP Revenue: ${payload.projectName} (${payload.location.buildingName})`,
          referenceNumber: payload.referenceNumber,
        })
      );

      if (typeof db.logAudit === 'function') {
        await db.logAudit({
          actionCode: 'IGP',
          projectType: IGP_PROJECT_TYPES.FUTURE_IGP,
          module: 'Finance & IGP',
          performedBy: payload.collectedBy.name,
          itemName: payload.projectName,
          itemType: 'Future IGP Initiative',
          amountPHP: payload.amountCentavos / 100,
          summary: `Recorded ₱${formatCentavosToPHP(payload.amountCentavos)} for IGP project "${payload.projectName}"`,
        });
      }

      return {
        ...saved,
        ...(fundResult?.ledgerTxId
          ? { ledgerTxId: fundResult.ledgerTxId, ledgerRefNumber: fundResult.ledgerRefNumber }
          : {}),
      };
    },

    /**
     * Reverses and deletes a collection record (e.g. accidental double-entry or misinput)
     * and atomically decrements the IGP fund balance back.
     */
    async deleteVendingCollection(collectionId, reason = 'Administrative Reversal', actorUser = null) {
      if (!collectionId) throw new Error('Collection ID is required');

      let col = null;
      if (typeof db.getCollection === 'function') {
        col = await db.getCollection(collectionId);
      } else if (typeof db.listCollections === 'function') {
        const all = await db.listCollections();
        col = all.find((c) => c.id === collectionId);
      }

      if (!col) {
        throw new Error(`Collection not found with ID: ${collectionId}`);
      }

      const amountCentavos = col.amountCentavos || Math.round((col.amountPHP || 0) * 100);
      const wasPostedToLedger = Boolean(col.ledgerTxId || col.ledgerRefNumber);

      if (typeof db.deleteCollection === 'function') {
        await db.deleteCollection(collectionId);
      }

      // Reversal: subtract the collection amount from fund balance and post a compensating
      // ledger reversal only when the original collection was posted to `transactions`.
      await db.updateIgpFundBalance(
        -amountCentavos,
        wasPostedToLedger
          ? buildIgpLedgerMeta({
              collectionId,
              projectType: col.projectType || IGP_PROJECT_TYPES.VENDING_MACHINE,
              projectName: col.projectName || 'IGP Collection',
              amountCentavos,
              collector: buildCollectorInfo(actorUser),
              description: `Reversal of ${col.projectName || 'IGP Collection'} (${collectionId}): ${reason}`,
              isReversal: true,
              reversalOfTransactionId: col.ledgerTxId || col.ledgerRefNumber || null,
              reversalReason: reason,
            })
          : { postToLedger: false }
      );

      if (typeof db.logAudit === 'function') {
        await db.logAudit({
          actionCode: 'IGP_REVERSAL',
          projectType: col.projectType || IGP_PROJECT_TYPES.VENDING_MACHINE,
          module: 'Finance & IGP',
          performedBy: actorUser?.name || actorUser?.displayName || 'Authorized Auditor',
          itemName: col.projectName || 'Vending Collection',
          itemType: 'Collection Deletion & Reversal',
          amountPHP: -(amountCentavos / 100),
          summary: `Deleted collection ${collectionId} (₱${(amountCentavos / 100).toFixed(2)}) - Reason: ${reason}`,
        });
      }

      return { success: true, deletedId: collectionId, reversedCentavos: amountCentavos };
    },

    async getIgpSummaryMetrics() {
      const collections = await db.listCollections();
      const lockers = await db.listLockers();

      let vendingCentavos = 0;
      let lockersCentavos = 0;
      let customIgpCentavos = 0;

      for (const col of collections) {
        if (col.projectType === IGP_PROJECT_TYPES.VENDING_MACHINE) {
          vendingCentavos += col.amountCentavos || 0;
        } else if (col.projectType === IGP_PROJECT_TYPES.LOCKER_RENTAL) {
          lockersCentavos += col.amountCentavos || 0;
        } else if (col.projectType === IGP_PROJECT_TYPES.FUTURE_IGP) {
          customIgpCentavos += col.amountCentavos || 0;
        }
      }

      const occupiedCount = lockers.filter((l) => l.status === LOCKER_STATUSES.OCCUPIED).length;
      const totalLockers = lockers.length;

      return {
        totalCollectionsCentavos: vendingCentavos + lockersCentavos + customIgpCentavos,
        totalCollectionsPHP: (vendingCentavos + lockersCentavos + customIgpCentavos) / 100,
        vendingCollectionsPHP: vendingCentavos / 100,
        lockersCollectionsPHP: lockersCentavos / 100,
        customIgpCollectionsPHP: customIgpCentavos / 100,
        occupiedLockers: occupiedCount,
        availableLockers: totalLockers - occupiedCount,
        totalLockers,
      };
    },
  };
}

/**
 * Creates browser Firestore-backed IGP Project Service instance
 */
export function createBrowserIgpProjectService() {
  // Dynamic import or direct references for browser Firestore environment
  const browserDb = {
    async getLocker(id) {
      const snap = await getDoc(doc(db, 'lockers', id));
      return snap.exists() ? snap.data() : null;
    },
    async listLockers() {
      const snap = await getDocs(collection(db, 'lockers'));
      return snap.docs.map((d) => d.data());
    },
    async saveLocker(id, data) {
      await setDoc(doc(db, 'lockers', id), data, { merge: true });
      return data;
    },
    async addCollection(data) {
      const ref = await addDoc(collection(db, 'igpCollections'), data);
      return { id: ref.id, ...data };
    },
    async deleteCollection(id) {
      await deleteDoc(doc(db, 'igpCollections', id));
      return true;
    },
    async getCollection(id) {
      const snap = await getDoc(doc(db, 'igpCollections', id));
      return snap.exists() ? { id: snap.id, ...snap.data() } : null;
    },
    async listCollections() {
      const snap = await getDocs(query(collection(db, 'igpCollections'), orderBy('createdAt', 'desc')));
      return snap.docs.map((d) => {
        const data = d.data() || {};
        const amountCentavos = typeof data.amountCentavos === 'number' && !isNaN(data.amountCentavos)
          ? data.amountCentavos
          : toCentavosSafe(data.amountPHP || 0);
        const amountPHP = typeof data.amountPHP === 'number' && !isNaN(data.amountPHP)
          ? data.amountPHP
          : (amountCentavos / 100);
        return {
          id: d.id,
          ...data,
          amountCentavos,
          amountPHP,
        };
      });
    },
    async getIgpFund() {
      const snap = await getDoc(doc(db, 'fundAccounts', 'fund_igp_main'));
      return snap.exists() ? snap.data() : null;
    },
    async updateIgpFundBalance(deltaCentavos, ledgerMeta = null) {
      const fundRef = doc(db, 'fundAccounts', 'fund_igp_main');
      const result = await runTransaction(db, async (tx) => {
        const snap = await tx.get(fundRef);
        const fundData = snap.exists() ? snap.data() : {};

        // Pre-read original ledger transaction if reversing so we can atomically mark it
        // status='reversed' (prevents double-reversal from FundGovernance) before any writes.
        let origTxRef = null;
        let origTxSnap = null;
        const origKey = ledgerMeta?.isReversal ? ledgerMeta?.transaction?.reversalOfTransactionId : null;
        if (
          origKey &&
          typeof origKey === 'string' &&
          !origKey.startsWith('IGP-') &&
          !isNormalizedLedgerRef(origKey)
        ) {
          origTxRef = doc(db, 'transactions', origKey);
          origTxSnap = await tx.get(origTxRef);
        }

        const currentBal = fundData.balanceCentavos || 0;
        const newBal = Math.max(0, currentBal + deltaCentavos);

        tx.set(
          fundRef,
          {
            balanceCentavos: newBal,
            topLevelCategory: 'IGP',
            displayName: fundData.displayName || 'Income-Generating Projects (IGP)',
            updatedAt: new Date().toISOString(),
          },
          { merge: true }
        );

        let ledgerTxId = null;
        let ledgerRefNumber = null;

        if (ledgerMeta && ledgerMeta.postToLedger !== false && ledgerMeta.transaction) {
          if (origTxRef && origTxSnap?.exists() && origTxSnap.data()?.status === TRANSACTION_STATUSES.POSTED) {
            tx.update(origTxRef, {
              status: TRANSACTION_STATUSES.REVERSED,
              reversedAt: serverTimestamp(),
              reversedBy: ledgerMeta.transaction.createdBy || 'Authorized Officer',
              reversalReason: ledgerMeta.transaction.reversalReason || 'Administrative Reversal',
            });
          }

          const txRef = doc(collection(db, 'transactions'));
          ledgerTxId = txRef.id;
          ledgerRefNumber = ledgerMeta.transaction.refNumber;
          const storageLocation = fundData.bankAccountReference || 'Custodial Lockbox';

          tx.set(txRef, {
            ...ledgerMeta.transaction,
            reversedTransactionType: ledgerMeta.isReversal ? TRANSACTION_TYPES.COLLECTION : null,
            storageLocation,
            createdAt: serverTimestamp(),
            postedAt: serverTimestamp(),
            status: TRANSACTION_STATUSES.POSTED,
          });

          if (!ledgerMeta.isReversal && ledgerMeta.collectionId) {
            tx.set(
              doc(db, 'igpCollections', ledgerMeta.collectionId),
              { ledgerTxId, ledgerRefNumber },
              { merge: true }
            );
          }
        }

        return { balanceCentavos: newBal, ledgerTxId, ledgerRefNumber };
      });

      notifyFinanceUpdated({
        fundAccountId: 'fund_igp_main',
        source: ledgerMeta?.transaction?.source || 'IGP_COLLECTION',
        ledgerTxId: result.ledgerTxId,
        refNumber: result.ledgerRefNumber,
      });

      return result;
    },
    async logAudit(entry) {
      if (auditService && typeof auditService.log === 'function') {
        await auditService.log(entry);
      }
    },
  };

  return createIgpProjectService({ db: browserDb });
}
