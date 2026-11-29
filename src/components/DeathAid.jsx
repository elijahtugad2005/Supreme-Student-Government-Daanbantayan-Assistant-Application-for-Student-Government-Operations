import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { collection, query, where, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase/firebaseConfig';
import { useAuth } from './AuthContext/AuthContext.jsx';
import { COLLEGE_LIST, getPrograms } from '../utils/academics';
import {
  DEATH_AID_COLLECTION_STATUS,
  DEATH_AID_DEBT_TYPES,
  DEATH_AID_DEBT_TYPE_LABELS,
  DEATH_AID_REMITTANCE_STATUS,
  DEATH_AID_STATUS_LABELS,
  canManageDeathAid,
} from '../utils/permissions';
import {
  attachDebtDetails,
  computeFromCollectedAmount,
  computeOutstanding,
  computeTotals,
  denyRemittance,
  getActivePendingForRoster,
  getActivePendingForSectionKey,
  listAuditLog,
  listCollections,
  listPendingCollections,
  listVerifiedRosters,
  recordMultiBeneficiaryCollection,
  recordRemittance,
  recordSectionCollection,
  revokeCollectionVerification,
  splitCollectionAcrossBeneficiaries,
} from '../services/deathAidService';
import { S, T, banner as bannerStyle, statusPill } from '../utils/themeStyles';
import { BeneficiariesView, BeneficiaryPicker, FundReleaseView } from './DeathAidBeneficiaries.jsx';
import {
  HiClipboardCheck,
  HiExclamation,
  HiCheckCircle,
  HiCheck,
  HiX,
  HiInformationCircle,
  HiClock,
  HiBan,
  HiXCircle,
} from 'react-icons/hi';

const peso = (n) =>
  `₱${Number(n || 0).toLocaleString('en-PH', {
    minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;

const formatDate = (value) => {
  if (!value) return '—';
  const d = typeof value.toDate === 'function' ? value.toDate() : new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
};

const OFFICER_TABS = [
  { id: 'record', label: 'Record Collection' },
  { id: 'beneficiaries', label: 'Beneficiaries & Memos' },
  { id: 'pending', label: 'Pending Verification' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'release', label: 'Fund Release' },
  { id: 'discrepancies', label: 'Discrepancies' },
  { id: 'denied', label: 'Denied / Voided' },
  { id: 'outstanding', label: 'Outstanding' },
  { id: 'audit', label: 'Audit Trail' },
];

const SUBMITTER_TABS = [
  { id: 'record', label: 'Submit Collection' },
  { id: 'my_submissions', label: 'My Submissions' },
  { id: 'confirmed', label: 'Confirmed Collections' },
];

function DeathAid() {
  const { currentUser, userRole, userName } = useAuth();
  const isManager = canManageDeathAid({ role: userRole });
  const actor = {
    uid: currentUser?.uid || null,
    name: userName || currentUser?.displayName || '',
    role: userRole || null,
  };

  const tabs = isManager ? OFFICER_TABS : SUBMITTER_TABS;

  const [tab, setTab] = useState('record');
  const [banner, setBanner] = useState(null);
  const [pendingCount, setPendingCount] = useState(0);

  const say = useCallback((type, message) => setBanner({ type, message }), []);

  // Listen to pending death aid collections in real time for live indicators (officers only)
  useEffect(() => {
    if (!isManager) {
      setPendingCount(0);
      return undefined;
    }
    let alive = true;
    const q = query(
      collection(db, 'deathAidCollections'),
      where('status', '==', DEATH_AID_COLLECTION_STATUS.FOR_VERIFICATION)
    );
    const unsub = onSnapshot(
      q,
      (snapshot) => {
        if (alive) setPendingCount(snapshot.size);
      },
      () => {
        if (alive) setPendingCount(0);
      }
    );
    return () => {
      alive = false;
      unsub();
    };
  }, [isManager]);

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.headerTopRow}>
          <h2 style={styles.mainTitle}>TECHNOCARES</h2>
          {isManager ? (
            pendingCount > 0 ? (
              <div style={styles.headerPendingPill} title={`${pendingCount} pending verification`}>
                <span style={styles.pulseDot} />
                <span>{pendingCount} PENDING VERIFICATION</span>
              </div>
            ) : (
              <div style={styles.headerSettledPill}>
                <HiCheckCircle style={{ fontSize: '1.05rem' }} />
                <span>REMITTANCES SETTLED</span>
              </div>
            )
          ) : (
            <div style={styles.headerSubmitterPill}>
              <HiInformationCircle style={{ fontSize: '1.05rem', color: T.accent }} />
              <span>
                ROLE: {String(userRole || 'Guest').toUpperCase()} · SECTION SUBMITTER
              </span>
            </div>
          )}
        </div>
        <p style={styles.headerSubtitle}>
          {isManager
            ? 'Record what a section handed in, verify remittances, and track what is still owed.'
            : 'Submit your section collection count for verification and track officer remittance confirmation.'}
        </p>
      </div>

      {banner && (
        <div style={styles.banner(banner.type)}>{banner.message}</div>
      )}

      {/* Global pending indicator banner for officers */}
      {isManager && pendingCount > 0 && tab !== 'pending' && (
        <div style={styles.pendingActionAlert}>
          <div style={styles.pendingAlertContent}>
            <span style={styles.pendingAlertIcon}>⚠️</span>
            <div>
              <strong>Action Required:</strong> There {pendingCount === 1 ? 'is' : 'are'}{' '}
              <strong>{pendingCount}</strong> pending death contribution{pendingCount === 1 ? '' : 's'} awaiting cash remittance verification.
            </div>
          </div>
          <button
            type="button"
            onClick={() => setTab('pending')}
            style={styles.pendingAlertBtn}
          >
            Review Pending ({pendingCount}) →
          </button>
        </div>
      )}

      <div style={styles.tabBar}>
        {tabs.map((t) => {
          const isPendingTab = t.id === 'pending';
          const isActive = t.id === tab;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              style={{ ...styles.tabButton, ...(isActive ? styles.tabButtonActive : {}) }}
            >
              <span>{t.label}</span>
              {isPendingTab && pendingCount > 0 && (
                <span
                  style={styles.tabPendingBadge(isActive)}
                  title={`${pendingCount} pending death contributions awaiting remittance`}
                >
                  <span style={styles.tabPulseDot} />
                  {pendingCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'record' && <RecordView actor={actor} say={say} isManager={isManager} />}
      {tab === 'my_submissions' && <MySubmissionsView actor={actor} say={say} />}
      {isManager && tab === 'beneficiaries' && <BeneficiariesView actor={actor} say={say} />}
      {isManager && tab === 'pending' && <PendingView actor={actor} say={say} />}
      {tab === 'confirmed' && (
        <StatusListView
          status={DEATH_AID_COLLECTION_STATUS.CONFIRMED}
          title="Confirmed Collections"
          say={say}
          actor={actor}
          isManager={isManager}
        />
      )}
      {isManager && tab === 'release' && <FundReleaseView actor={actor} say={say} />}
      {isManager && <>{tab === 'discrepancies' && <DiscrepancyView say={say} actor={actor} isManager={isManager} />}</>}
      {isManager && tab === 'denied' && (
        <StatusListView
          status={DEATH_AID_COLLECTION_STATUS.DENIED}
          title="Denied / Voided Collections"
          empty="No denied collections. Erroneous student submissions disclosed or denied by officers appear here."
          say={say}
        />
      )}
      {isManager && tab === 'outstanding' && <OutstandingView say={say} />}
      {isManager && tab === 'audit' && <AuditView say={say} />}
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// RECORD / SUBMIT — officer or mayor picks section & records collection
// ════════════════════════════════════════════════════════════
function RecordView({ actor, say, isManager = true }) {
  const [rosters, setRosters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [rosterId, setRosterId] = useState('');
  const [usePlaceholderSection, setUsePlaceholderSection] = useState(false);
  const [placeholderSectionName, setPlaceholderSectionName] = useState('');
  const [placeholderCollegeId, setPlaceholderCollegeId] = useState('');
  const [placeholderProgram, setPlaceholderProgram] = useState('');
  const [placeholderEstimatedEnrolled, setPlaceholderEstimatedEnrolled] = useState('');
  const [selectedBeneficiaries, setSelectedBeneficiaries] = useState([]);
  const [contribution, setContribution] = useState('1');
  const [beneficiaries, setBeneficiaries] = useState('');
  const [amountCollected, setAmountCollected] = useState('');
  const [amountDriven, setAmountDriven] = useState(true);
  const [submittedByName, setSubmittedByName] = useState(actor?.name || '');
  const [debtRecords, setDebtRecords] = useState([]);
  const [saving, setSaving] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [activePending, setActivePending] = useState(null);
  const [checkingPending, setCheckingPending] = useState(false);
  const [recordedModal, setRecordedModal] = useState(null);

  // Anti-Spam Rate-Limiting: 60-second cooldown countdown
  useEffect(() => {
    if (cooldown <= 0) return;
    const interval = setInterval(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!isManager && !actor?.uid) {
        setRosters([]);
        return;
      }
      const verified = await listVerifiedRosters(
        isManager ? undefined : { mayorUid: actor.uid }
      );
      setRosters(verified);
      if (isManager && verified.length === 0) {
        setUsePlaceholderSection(true);
      }
    } catch (error) {
      say('error', `Could not load sections: ${error.message}`);
    } finally {
      setLoading(false);
    }
  }, [say, isManager, actor?.uid]);

  useEffect(() => {
    load();
  }, [load]);

  const beneficiary = selectedBeneficiaries.length === 1 ? selectedBeneficiaries[0] : null;
  const isMultiBeneficiary = isManager && selectedBeneficiaries.length > 1;
  const roster = usePlaceholderSection ? null : rosters.find((r) => r.rosterId === rosterId) || null;
  // Member integration: A member who submitted the roster is integrated as the Section Mayor
  const isIntegratedMayor = Boolean(actor?.uid && roster?.mayorUid === actor.uid);

  // Anti-Spam Failsafe: Check if chosen section (verified or placeholder) already has an active pending collection
  useEffect(() => {
    const checkBeneficiaryId = selectedBeneficiaries[0]?.beneficiaryId || null;
    const scopeOpts = isManager ? undefined : { recordedByUid: actor?.uid };
    if (usePlaceholderSection) {
      const trimmedSec = placeholderSectionName.trim();
      if (!trimmedSec) {
        setActivePending(null);
        return;
      }
      let alive = true;
      setCheckingPending(true);
      getActivePendingForSectionKey(trimmedSec, checkBeneficiaryId, scopeOpts)
        .then((pending) => {
          if (alive) setActivePending(pending);
        })
        .catch(() => { })
        .finally(() => {
          if (alive) setCheckingPending(false);
        });
      return () => {
        alive = false;
      };
    }

    if (!rosterId || (!isManager && !actor?.uid)) {
      setActivePending(null);
      return;
    }
    let alive = true;
    setCheckingPending(true);
    getActivePendingForRoster(rosterId, checkBeneficiaryId, scopeOpts)
      .then((pending) => {
        if (alive) setActivePending(pending);
      })
      .catch((err) => {
        console.error('Failed checking active pending collection for section:', err);
      })
      .finally(() => {
        if (alive) setCheckingPending(false);
      });

    return () => {
      alive = false;
    };
  }, [rosterId, selectedBeneficiaries, usePlaceholderSection, placeholderSectionName, isManager, actor?.uid]);

  const effectiveEnrolledForCalc = useMemo(() => {
    if (!usePlaceholderSection) return roster?.studentCount ?? 0;
    const est = Number(placeholderEstimatedEnrolled) || 0;
    if (amountDriven && Number(amountCollected) > 0) {
      const perCaseAmt =
        selectedBeneficiaries.length > 1
          ? Number(amountCollected) / selectedBeneficiaries.length
          : Number(amountCollected);
      const rate = Number(contribution) > 0 ? Number(contribution) : 1;
      const derivedPaid = Math.floor((perCaseAmt + 1e-6) / rate);
      return Math.max(est, derivedPaid > 0 ? derivedPaid : 1);
    }
    const paid = Math.max(0, Number(beneficiaries) || 0);
    return Math.max(est, paid);
  }, [
    usePlaceholderSection,
    roster,
    placeholderEstimatedEnrolled,
    amountDriven,
    amountCollected,
    selectedBeneficiaries.length,
    contribution,
    beneficiaries,
  ]);

  const splitPreview = useMemo(() => {
    if (!isManager || selectedBeneficiaries.length === 0) return [];
    const totalAmt = amountDriven
      ? Number(amountCollected) || 0
      : (Number(beneficiaries) || 0) * (Number(contribution) || 0) * selectedBeneficiaries.length;
    if (totalAmt <= 0) return [];
    return splitCollectionAcrossBeneficiaries({
      totalCollectedAmount: totalAmt,
      beneficiariesList: selectedBeneficiaries,
      enrolledCount: usePlaceholderSection
        ? Number(placeholderEstimatedEnrolled) || 0
        : roster?.studentCount ?? 0,
      contributionPerBeneficiary: Number(contribution) > 0 ? Number(contribution) : null,
    });
  }, [
    isManager,
    selectedBeneficiaries,
    amountDriven,
    amountCollected,
    beneficiaries,
    contribution,
    usePlaceholderSection,
    placeholderEstimatedEnrolled,
    roster,
  ]);

  const totals = useMemo(() => {
    if (isManager && amountDriven && String(amountCollected).trim() !== '') {
      const perCaseAmt =
        selectedBeneficiaries.length > 1
          ? Number(amountCollected) / selectedBeneficiaries.length
          : Number(amountCollected);
      return computeFromCollectedAmount({
        enrolledCount: usePlaceholderSection
          ? Number(placeholderEstimatedEnrolled) || 0
          : roster?.studentCount ?? 0,
        contribution,
        collectedAmount: perCaseAmt,
      });
    }
    return computeTotals(effectiveEnrolledForCalc, contribution, beneficiaries);
  }, [
    isManager,
    amountDriven,
    amountCollected,
    selectedBeneficiaries.length,
    usePlaceholderSection,
    placeholderEstimatedEnrolled,
    roster,
    contribution,
    beneficiaries,
    effectiveEnrolledForCalc,
  ]);

  const handleAmountCollectedChange = (val) => {
    setAmountCollected(val);
    setAmountDriven(true);
    const num = Number(val);
    const rate = Number(contribution) > 0 ? Number(contribution) : 1;
    const caseCount = Math.max(1, selectedBeneficiaries.length);
    if (val !== '' && Number.isFinite(num) && num >= 0) {
      const perCase = num / caseCount;
      const derivedPaid = Math.floor((perCase + 1e-6) / rate);
      setBeneficiaries(String(derivedPaid));
    } else {
      setBeneficiaries('');
    }
  };

  const handlePayingCountChange = (val) => {
    setBeneficiaries(val);
    setAmountDriven(false);
    const countNum = Number(val);
    const rate = Number(contribution) > 0 ? Number(contribution) : 0;
    const caseCount = Math.max(1, selectedBeneficiaries.length);
    if (val !== '' && Number.isFinite(countNum) && countNum >= 0 && rate > 0) {
      const total = Math.round(countNum * rate * caseCount * 100) / 100;
      setAmountCollected(String(total));
    } else {
      setAmountCollected('');
    }
  };

  const pick = (id) => {
    setRosterId(id);
    const found = rosters.find((r) => r.rosterId === id);
    setDebtRecords(
      Array.from({ length: found?.studentCount ?? 0 }, (_, i) => ({
        studentName: found?.students?.[i]?.name || '',
        debtType: DEATH_AID_DEBT_TYPES.NAMED,
        note: '',
      }))
    );
    setBeneficiaries('');
    // Auto-fill submitter name if integrated mayor or signed in, otherwise let guest type their name
    if (actor?.uid && found?.mayorUid === actor.uid) {
      setSubmittedByName(actor.name || found.mayorName || '');
    } else if (actor?.name) {
      setSubmittedByName(actor.name);
    }
  };

  const addDebt = () =>
    setDebtRecords((prev) => [
      ...prev,
      { studentName: '', debtType: DEATH_AID_DEBT_TYPES.ANONYMOUS, note: '' },
    ]);

  const updateDebt = (i, patch) =>
    setDebtRecords((prev) => prev.map((row, idx) => (idx === i ? { ...row, ...patch } : row)));

  const removeDebt = (i) => setDebtRecords((prev) => prev.filter((_, idx) => idx !== i));

  const effectiveDebts = debtRecords.slice(0, totals.debtCount);

  // Validation: Section (verified or placeholder) and Name MUST be indicated first
  const hasIndicatedSectionAndName = Boolean(
    (usePlaceholderSection ? placeholderSectionName.trim() : roster) && submittedByName.trim()
  );

  const placeholderCollegeObj = COLLEGE_LIST.find((c) => c.id === placeholderCollegeId) || null;
  const placeholderPrograms = useMemo(
    () => getPrograms(placeholderCollegeId),
    [placeholderCollegeId]
  );

  const handleSave = async () => {
    if (usePlaceholderSection) {
      if (!placeholderSectionName.trim()) {
        return say('error', 'Enter the section name for the placeholder section.');
      }
    } else if (!roster) {
      return say('error', 'Select a section first.');
    }
    if (selectedBeneficiaries.length === 0) {
      return say('error', 'Choose at least one Death Aid / TechnoCare beneficiary first.');
    }
    const trimmedName = submittedByName.trim();
    if (!trimmedName) {
      return say('error', 'Please enter your full name as the submitter.');
    }
    const useDirectOfficerAmount =
      isManager && amountDriven && String(amountCollected).trim() !== '';
    if (useDirectOfficerAmount) {
      const amtNum = Number(amountCollected);
      if (!Number.isFinite(amtNum) || amtNum <= 0) {
        return say('error', 'Enter the total amount collected from this section (greater than ₱0.00).');
      }
    } else {
      if (beneficiaries === '' || Number.isNaN(Number(beneficiaries))) {
        return say('error', 'Enter either the amount collected (₱) or how many students paid.');
      }
      if (Number(beneficiaries) < 0) {
        return say('error', 'Number of paying students cannot be negative.');
      }
    }
    if (Number(contribution) <= 0) {
      return say('error', 'Contribution per student must be greater than zero.');
    }
    if (cooldown > 0) {
      return say('error', `Rate limited: Please wait ${cooldown} seconds before submitting again.`);
    }
    const targetSectionLabel = usePlaceholderSection ? placeholderSectionName.trim() : roster.section;
    if (!isMultiBeneficiary && activePending) {
      return say(
        'error',
        `Section ${targetSectionLabel} already has an active submission (${activePending.collectionId}) awaiting officer verification.`
      );
    }

    const placeholderObj = usePlaceholderSection
      ? {
        section: placeholderSectionName.trim(),
        college: placeholderCollegeObj?.label || '',
        program: placeholderProgram || '',
        estimatedEnrolled: placeholderEstimatedEnrolled || null,
      }
      : null;

    setSaving(true);
    try {
      if (isMultiBeneficiary) {
        const totalCash = useDirectOfficerAmount
          ? Number(amountCollected)
          : Math.round(Number(beneficiaries) * Number(contribution) * selectedBeneficiaries.length * 100) / 100;
        const batch = await recordMultiBeneficiaryCollection({
          roster: usePlaceholderSection ? null : roster,
          placeholderSection: placeholderObj,
          beneficiariesList: selectedBeneficiaries,
          totalCollectedAmount: totalCash,
          contributionPerBeneficiary: Number(contribution) || 1,
          debtRecords: [],
          submittedByName: trimmedName,
          recorder: actor,
        });

        say(
          'success',
          `Recorded ${batch.items.length} beneficiary collections totaling ${peso(batch.totalCollectedAmount)} for ${targetSectionLabel}${usePlaceholderSection ? ' (Placeholder Section created for Class Mayor to update)' : ''}.`
        );

        setRecordedModal({
          collectionId: batch.items.map((it) => it.collectionId).join(', '),
          section: targetSectionLabel,
          isPlaceholderSection: usePlaceholderSection,
          beneficiaryName: `${batch.items.length} Beneficiary Cases (${batch.items.map((it) => `${it.beneficiary.studentName}: ${peso(it.shareAmount)}`).join(' · ')})`,
          aidType: batch.items[0]?.beneficiary?.aidType || 'death_aid',
          beneficiaryCount: batch.items[0]?.totals?.beneficiaryCount || 0,
          enrolledCount: batch.items[0]?.totals?.enrolledCount || 0,
          collectedAmount: batch.totalCollectedAmount,
          debtCount: batch.items[0]?.totals?.debtCount || 0,
          debtAmount: batch.items.reduce((s, it) => s + (it.totals?.debtAmount || 0), 0),
          isManager,
        });
      } else {
        const singleTarget = selectedBeneficiaries[0];
        const id = await recordSectionCollection({
          roster: usePlaceholderSection ? null : roster,
          placeholderSection: placeholderObj,
          beneficiary: singleTarget,
          contribution: Number(contribution) || 0,
          beneficiaries: Number(beneficiaries) || 0,
          directAmount: useDirectOfficerAmount ? Number(amountCollected) : null,
          debtRecords: effectiveDebts,
          submittedByName: trimmedName,
          recorder: actor,
        });

        say(
          'success',
          isManager
            ? `${id} recorded${usePlaceholderSection ? ' (Placeholder Section created for Class Mayor to update)' : ''}: ${totals.beneficiaryCount} student(s) paid, ${peso(totals.collectedAmount)} collected, ${totals.debtCount} owing ${peso(totals.debtAmount)}.`
            : `${id} submitted successfully! Please bring the collected cash (${peso(totals.collectedAmount)}) to an SSG officer to verify and complete the remittance.`
        );

        setRecordedModal({
          collectionId: id,
          section: targetSectionLabel,
          isPlaceholderSection: usePlaceholderSection,
          beneficiaryName: singleTarget.studentName,
          aidType: singleTarget.aidType,
          beneficiaryCount: totals.beneficiaryCount,
          enrolledCount: totals.enrolledCount,
          collectedAmount: totals.collectedAmount,
          debtCount: totals.debtCount,
          debtAmount: totals.debtAmount,
          isManager,
        });
      }

      // Start 60-second anti-spam cooldown timer
      setCooldown(60);
      setRosterId('');
      setPlaceholderSectionName('');
      setPlaceholderCollegeId('');
      setPlaceholderProgram('');
      setPlaceholderEstimatedEnrolled('');
      setSelectedBeneficiaries([]);
      setBeneficiaries('');
      setAmountCollected('');
      setSubmittedByName(actor?.name || '');
      setDebtRecords([]);
      setActivePending(null);
    } catch (error) {
      say('error', error.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={styles.formWrapper}>
      <div style={styles.sectionHeaderRow}>
        <h3 style={styles.sectionTitle}>
          {isManager ? 'Record Collection' : 'Submit Section Collection'}
        </h3>
        {cooldown > 0 && (
          <div style={styles.cooldownBadge}>
            <HiClock style={{ fontSize: '1rem' }} />
            <span>Anti-Spam Cooldown: {cooldown}s</span>
          </div>
        )}
      </div>

      {!isManager && (
        <div style={styles.notice}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.6rem' }}>
            <HiInformationCircle style={{ fontSize: '1.3rem', color: T.accent, flexShrink: 0, marginTop: '0.15rem' }} />
            <div>
              <strong>Guests & Section Members:</strong> You can submit your section's contributions. Please indicate your <strong>Section</strong> and <strong>Submitter Full Name</strong> below first before entering student counts.
              <div style={{ marginTop: '0.45rem', fontSize: '0.84rem', color: T.textMuted, lineHeight: '1.45' }}>
                📌 <strong>Roster Requirement:</strong> A section requires a verified classroom roster to calculate expected contributions. If your section is missing from the list, please <strong>submit a roster first</strong> or use your <strong>registered account to submit a roster</strong> under{' '}
                <a href="/sections-contributions?tab=roster" style={{ color: T.accent, textDecoration: 'underline', fontWeight: 600 }}>
                  Sections &amp; Rosters
                </a>{' '}
                for officer verification.
              </div>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <p style={styles.helperText}>Loading sections…</p>
      ) : !isManager && rosters.length === 0 ? (
        <div style={{ ...styles.notice, borderLeft: `4px solid ${T.warning}`, margin: '1rem 0' }}>
          <p style={{ margin: 0, fontWeight: 600, color: T.warning }}>No verified rosters available yet.</p>
          <p style={{ margin: '0.4rem 0 0 0', fontSize: '0.85rem', color: T.text }}>
            A section needs a verified classroom roster before its collections can be recorded. Please <strong>submit a roster first</strong> or use a <strong>registered account to submit your roster</strong> in{' '}
            <a href="/sections-contributions?tab=roster" style={{ color: T.accent, textDecoration: 'underline', fontWeight: 600 }}>
              Sections &amp; Rosters
            </a>.
          </p>
        </div>
      ) : (
        <>
          {/* STEP 0: WHICH DEATH AID / TECHNOCARE BENEFICIARY (MULTI-SELECT FOR OFFICERS) */}
          <BeneficiaryPicker
            value={beneficiary}
            onChange={(item) => {
              setSelectedBeneficiaries(item ? [item] : []);
              if (item?.defaultContribution > 0) setContribution(String(item.defaultContribution));
            }}
            multiple={isManager}
            selectedList={selectedBeneficiaries}
            onChangeMultiple={(nextList) => {
              setSelectedBeneficiaries(nextList);
              if (nextList.length === 1 && nextList[0]?.defaultContribution > 0) {
                setContribution(String(nextList[0].defaultContribution));
              }
            }}
            say={say}
          />

          {/* OFFICER MODE TOGGLE: VERIFIED ROSTER VS UNLISTED PLACEHOLDER SECTION */}
          {isManager && (
            <div style={{ marginBottom: '1rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <button
                type="button"
                onClick={() => {
                  setUsePlaceholderSection(false);
                  setActivePending(null);
                }}
                disabled={rosters.length === 0}
                style={
                  !usePlaceholderSection && rosters.length > 0
                    ? styles.verifyButton
                    : { ...styles.secondaryButton, ...(rosters.length === 0 ? styles.disabled : {}) }
                }
              >
                Verified Class Roster ({rosters.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setUsePlaceholderSection(true);
                  setRosterId('');
                  setActivePending(null);
                }}
                style={usePlaceholderSection ? styles.verifyButton : styles.secondaryButton}
              >
                + Record Unlisted Section (Placeholder)
              </button>
            </div>
          )}

          {/* STEP 1: SECTION & SUBMITTER NAME (REQUIRED FIRST) */}
          <div style={{ marginBottom: '1.25rem' }}>
            {usePlaceholderSection && isManager ? (
              <>
                <div style={{ ...styles.notice, marginBottom: '0.9rem' }}>
                  <strong>Placeholder Section Mode (Authorized Officers):</strong> Enter the section name below to record
                  the collection even without a Class Roster yet. A placeholder section will be added in{' '}
                  <strong>Class Roster Registry</strong> so the Class Mayor can simply claim and upload their official list later.
                </div>
                <div style={styles.formRow}>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>
                      1. Section Name (Placeholder) <span style={{ color: T.error }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={placeholderSectionName}
                      onChange={(e) => setPlaceholderSectionName(e.target.value)}
                      placeholder="e.g. BSIT - 2C"
                      style={{
                        ...styles.input,
                        ...(!placeholderSectionName.trim() ? styles.inputRequiredHighlight : {}),
                      }}
                    />
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.label}>
                      2. Submitter Full Name <span style={{ color: T.error }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={submittedByName}
                      onChange={(e) => setSubmittedByName(e.target.value)}
                      placeholder="Who handed in the cash"
                      style={{
                        ...styles.input,
                        ...(!submittedByName.trim() ? styles.inputRequiredHighlight : {}),
                      }}
                    />
                  </div>
                </div>

                <div style={styles.formRow}>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>College (Optional — auto-inferred if blank)</label>
                    <select
                      value={placeholderCollegeId}
                      onChange={(e) => {
                        setPlaceholderCollegeId(e.target.value);
                        setPlaceholderProgram('');
                      }}
                      style={styles.select}
                    >
                      <option value="">Auto-detect from section name</option>
                      {COLLEGE_LIST.map((col) => (
                        <option key={col.id} value={col.id}>
                          {col.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.label}>Program (Optional)</label>
                    <select
                      value={placeholderProgram}
                      onChange={(e) => setPlaceholderProgram(e.target.value)}
                      disabled={!placeholderCollegeId}
                      style={styles.select}
                    >
                      <option value="">
                        {placeholderCollegeId ? 'Select program' : 'Auto-detect from section name'}
                      </option>
                      {placeholderPrograms.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={styles.formGroup}>
                    <label style={styles.label}>Estimated Class Size (Optional)</label>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      value={placeholderEstimatedEnrolled}
                      onChange={(e) => setPlaceholderEstimatedEnrolled(e.target.value)}
                      placeholder="Defaults to paying count"
                      style={styles.input}
                    />
                  </div>
                </div>
              </>
            ) : (
              <div style={styles.formRow}>
                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    1. Select Section <span style={{ color: T.error }}>*</span>
                  </label>
                  <select value={rosterId} onChange={(e) => pick(e.target.value)} style={styles.select}>
                    <option value="">-- Choose your section --</option>
                    {rosters.map((r) => {
                      const isMySection = actor?.uid && r.mayorUid === actor.uid;
                      return (
                        <option key={r.rosterId} value={r.rosterId}>
                          {r.section} · {r.program} · {r.studentCount} enrolled
                          {isMySection ? ' ★ (Your Section - Integrated Mayor)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    2. Submitter Full Name <span style={{ color: T.error }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={submittedByName}
                    onChange={(e) => setSubmittedByName(e.target.value)}
                    placeholder="Enter your first and last name"
                    style={{
                      ...styles.input,
                      ...(!submittedByName.trim() ? styles.inputRequiredHighlight : {}),
                    }}
                  />
                </div>
              </div>
            )}

            {/* MAYOR & SUBMITTER NAME INDICATOR */}
            {roster && (
              isIntegratedMayor ? (
                <div style={styles.mayorIntegratedCard}>
                  <HiCheckCircle style={{ fontSize: '1.4rem', color: T.success, flexShrink: 0, marginTop: '0.1rem' }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 'bold', color: T.success, fontSize: '0.92rem' }}>
                      ⭐ Integrated Section Mayor: {actor.name || submittedByName} (Member Account)
                    </div>
                    <div style={{ fontSize: '0.82rem', color: T.text, marginTop: '0.25rem', lineHeight: '1.4' }}>
                      You submitted the official roster for <strong>{roster.section}</strong>. As the designated Section Mayor, you have authority to submit Death Aid collections and modify this section's student list in the roster registry.
                    </div>
                    <div style={{ marginTop: '0.45rem' }}>
                      <a
                        href="/sections-contributions?tab=roster"
                        style={styles.rosterLinkBtn}
                      >
                        Modify / View Class List in Sections & Rosters →
                      </a>
                    </div>
                  </div>
                </div>
              ) : (
                <div style={styles.mayorIndicator}>
                  <HiInformationCircle style={{ fontSize: '1.3rem', color: T.accent, flexShrink: 0 }} />
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '0.85rem' }}>
                      <strong>Section Mayor on file:</strong> {roster.mayorName || 'No mayor assigned'}
                    </div>
                    <div style={{ fontSize: '0.8rem', color: T.textMuted, marginTop: '0.2rem' }}>
                      Submitting as:{' '}
                      <strong>{submittedByName.trim() || '(Please enter your name above)'}</strong>{' '}
                      ({actor.role === 'member' ? 'Member' : 'Guest / Student Submitter'})
                    </div>
                  </div>
                </div>
              )
            )}
          </div>

          {/* STEP 1 GUIDANCE NOTICE IF SECTION OR NAME IS MISSING */}
          {!hasIndicatedSectionAndName && (
            <div style={styles.stepGuidanceBox}>
              <HiInformationCircle style={{ fontSize: '1.3rem', color: T.accent, flexShrink: 0 }} />
              <div>
                <strong>Step 1 Required:</strong> Please select your <strong>Section</strong> and provide your{' '}
                <strong>Submitter Full Name</strong> above to unlock the collection and payment details.
              </div>
            </div>
          )}

          {checkingPending && (
            <p style={styles.helperText}>Checking section collection status…</p>
          )}

          {activePending && (
            <div style={styles.antiSpamWarning}>
              <HiBan style={{ fontSize: '1.5rem', color: T.warning, flexShrink: 0, marginTop: '0.15rem' }} />
              <div>
                <div style={{ fontWeight: 'bold', fontSize: '0.95rem', color: T.warning, marginBottom: '0.25rem' }}>
                  Submission Locked: Active Collection Pending Verification
                </div>
                <div style={{ fontSize: '0.85rem', lineHeight: '1.5', color: T.text }}>
                  Section <strong>{roster?.section}</strong> already has an active submission (
                  <code style={{ color: T.accent, fontWeight: 'bold' }}>{activePending.collectionId}</code>
                  ) filed by <strong>{activePending.recordedByName || activePending.submittedByName || 'Mayor'}</strong> on{' '}
                  {formatDate(activePending.submittedAt)}.
                </div>
                <div style={{ fontSize: '0.8rem', color: T.textMuted, marginTop: '0.35rem' }}>
                  To prevent duplicate filings and spam attacks, another collection cannot be submitted until an SSG officer verifies or settles this pending remittance.
                </div>
              </div>
            </div>
          )}

          {/* STEP 2: DIRECT AMOUNT COLLECTED (AUTO-CALCULATED) & STUDENT COUNT */}
          {hasIndicatedSectionAndName && (
            <>
              <div style={styles.formRow}>
                {isManager && (
                  <div style={styles.formGroup}>
                    <label style={styles.label}>
                      Total Amount Collected from Section (₱) <span style={{ color: T.accent }}>★ Auto-calculates</span>
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={amountCollected}
                      onChange={(e) => handleAmountCollectedChange(e.target.value)}
                      placeholder="e.g. 200.00 (no mental math needed)"
                      style={styles.input}
                    />
                    <span style={styles.helperText}>
                      {isMultiBeneficiary
                        ? `Automatically splits evenly across ${selectedBeneficiaries.length} selected beneficiaries.`
                        : 'Type total cash handed in — paying students and balance compute automatically.'}
                    </span>
                  </div>
                )}

                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    Contribution per student{isMultiBeneficiary ? ' per beneficiary' : ''} (₱)
                  </label>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={contribution}
                    onChange={(e) => setContribution(e.target.value)}
                    style={styles.input}
                  />
                </div>

                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    Students who paid {isManager && amountDriven && amountCollected ? '(Auto-calculated)' : ''}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={beneficiaries}
                    onChange={(e) => handlePayingCountChange(e.target.value)}
                    placeholder="e.g., 39"
                    style={styles.input}
                  />
                </div>
              </div>

              {isMultiBeneficiary && splitPreview.length > 0 && (
                <div style={{ ...styles.notice, marginBottom: '1rem' }}>
                  <div style={{ fontWeight: 700, color: T.text, marginBottom: '0.35rem' }}>
                    Auto-Split Calculation ({selectedBeneficiaries.length} Beneficiaries · Total{' '}
                    {peso(splitPreview.reduce((s, r) => s + r.shareAmount, 0))})
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                    {splitPreview.map((item) => (
                      <span key={item.beneficiary.beneficiaryId} style={statusPill('info')}>
                        {item.beneficiary.studentName}: {peso(item.shareAmount)} ({item.totals.beneficiaryCount} paid)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div style={styles.summaryGrid}>
                <SummaryTile label="Enrolled" value={String(totals.enrolledCount)} />
                <SummaryTile label="Students Paid" value={String(totals.beneficiaryCount)} tone={T.success} />
                <SummaryTile
                  label={isMultiBeneficiary ? 'Total Collected' : 'Collected'}
                  value={peso(
                    isMultiBeneficiary
                      ? splitPreview.reduce((s, r) => s + r.shareAmount, 0)
                      : totals.collectedAmount
                  )}
                />
                <SummaryTile
                  label={isMultiBeneficiary ? 'Per Beneficiary' : 'Expected'}
                  value={
                    isMultiBeneficiary
                      ? peso(splitPreview[0]?.shareAmount || 0)
                      : peso(totals.expectedCollection)
                  }
                />
                <SummaryTile label="Owing" value={`${totals.debtCount} · ${peso(totals.debtAmount)}`} tone={T.warning} />
              </div>

              {totals.wasClamped && roster && (
                <p style={styles.warning}>
                  That is more paying students than the {roster.studentCount} students enrolled on the
                  roster, so headcount was capped at {roster.studentCount}.
                </p>
              )}

              <div style={styles.debtHeader}>
                <div>
                  <h4 style={styles.debtTitle}>Who is owing</h4>
                  <p style={styles.helperText}>
                    Optional. Leave a row blank or mark it “not identified” if nobody was around to
                    ask. Names can be filled in later.
                  </p>
                </div>
                <button type="button" onClick={addDebt} style={styles.secondaryButton}>
                  + Add row
                </button>
              </div>

              {totals.debtCount === 0 ? (
                <p style={styles.helperText}>Everyone in this section paid. Nothing is outstanding.</p>
              ) : (
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr style={styles.tableHeaderRow}>
                        <th style={styles.tableHeader}>Student</th>
                        <th style={styles.tableHeader}>Reason</th>
                        <th style={styles.tableHeader}>Note</th>
                        <th style={styles.tableHeader}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {effectiveDebts.map((row, i) => (
                        <tr key={i} style={styles.tableRow}>
                          <td style={styles.tableCell}>
                            <input
                              type="text"
                              value={row.studentName}
                              disabled={row.debtType !== DEATH_AID_DEBT_TYPES.NAMED}
                              onChange={(e) => updateDebt(i, { studentName: e.target.value })}
                              placeholder="Unknown"
                              style={styles.input}
                            />
                          </td>
                          <td style={styles.tableCell}>
                            <select
                              value={row.debtType}
                              onChange={(e) => updateDebt(i, { debtType: e.target.value })}
                              style={styles.select}
                            >
                              {Object.entries(DEATH_AID_DEBT_TYPE_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td style={styles.tableCell}>
                            <input
                              type="text"
                              value={row.note}
                              onChange={(e) => updateDebt(i, { note: e.target.value })}
                              placeholder="optional"
                              style={styles.input}
                            />
                          </td>
                          <td style={styles.tableCell}>
                            <button type="button" onClick={() => removeDebt(i)} style={styles.linkButton}>
                              Remove
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div style={styles.buttonGroup}>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={saving || !hasIndicatedSectionAndName || (!isMultiBeneficiary && !!activePending) || cooldown > 0}
                  style={{
                    ...styles.submitButton,
                    ...(saving || !hasIndicatedSectionAndName || (!isMultiBeneficiary && !!activePending) || cooldown > 0 ? styles.disabled : {}),
                  }}
                >
                  {saving
                    ? 'Submitting Collection…'
                    : cooldown > 0
                      ? `Rate-Limited: Wait ${cooldown}s`
                      : !isMultiBeneficiary && activePending
                        ? 'Section Collection Already Pending'
                        : isMultiBeneficiary
                          ? `Record Collection (${selectedBeneficiaries.length} Beneficiaries · ${peso(splitPreview.reduce((s, r) => s + r.shareAmount, 0))})`
                          : isManager
                            ? 'Record Collection'
                            : 'Submit Collection for Verification'}
                </button>
                {cooldown > 0 && (
                  <span style={styles.muted}>
                    Anti-spam protection active. You can submit another collection in {cooldown}s.
                  </span>
                )}
              </div>
            </>
          )}
        </>
      )}

      {recordedModal &&
        createPortal(
          <div
            style={styles.modalBackdrop}
            onClick={() => setRecordedModal(null)}
            role="dialog"
            aria-modal="true"
            aria-label="Death Aid contribution recorded"
          >
            <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitleRow}>
                    <HiCheckCircle style={{ fontSize: '1.6rem', color: T.success, flexShrink: 0 }} />
                    <h3 style={styles.modalTitle}>
                      {recordedModal.isManager ? 'Contribution Recorded' : 'Contribution Submitted'}
                    </h3>
                  </div>
                  <p style={styles.modalSubtitle}>
                    Reference ID: <strong>{recordedModal.collectionId}</strong>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRecordedModal(null)}
                  style={styles.modalCloseBtn}
                  aria-label="Close confirmation modal"
                >
                  <HiX />
                </button>
              </div>

              <div style={styles.modalBody}>
                <div style={styles.modalIndicatorBox('success')}>
                  <div style={styles.modalIndicatorTitle('success')}>
                    <HiCheck />
                    <span>Saved to Death Aid / TechnoCare Ledger</span>
                  </div>
                  <p style={styles.modalIndicatorDesc}>
                    {recordedModal.isManager
                      ? recordedModal.isPlaceholderSection
                        ? `Your collection for ${recordedModal.section} has been recorded and registered as a Placeholder Section in Class Roster Registry for the Class Mayor to upload the official student list.`
                        : `Your collection for ${recordedModal.section} has been recorded and is ready for remittance verification.`
                      : `Your contribution for ${recordedModal.section} has been submitted! Please bring the collected cash (${peso(recordedModal.collectedAmount)}) to an SSG officer to verify and complete the remittance.`}
                  </p>
                </div>

                <div style={styles.modalCompareGrid}>
                  <div style={styles.modalCompareBox}>
                    <span style={styles.modalCompareLabel}>Section</span>
                    <span style={styles.modalCompareValue}>{recordedModal.section}</span>
                    <span style={styles.modalCompareSub}>
                      {recordedModal.beneficiaryCount}/{recordedModal.enrolledCount} paid
                    </span>
                  </div>
                  <div style={styles.modalCompareBox}>
                    <span style={styles.modalCompareLabel}>Collected</span>
                    <span style={{ ...styles.modalCompareValue, color: T.success }}>
                      {peso(recordedModal.collectedAmount)}
                    </span>
                    <span style={styles.modalCompareSub}>
                      {recordedModal.debtCount} owing ({peso(recordedModal.debtAmount)})
                    </span>
                  </div>
                </div>

                <div style={styles.modalNoteBox}>
                  <div style={{ fontSize: '0.8rem', color: T.textSoft }}>Beneficiary Case</div>
                  <div style={{ fontSize: '0.92rem', fontWeight: 700, color: T.text, marginTop: '0.2rem' }}>
                    {recordedModal.beneficiaryName} (
                    {recordedModal.aidType === 'technocare' ? 'TechnoCare' : 'Death Aid'})
                  </div>
                </div>
              </div>

              <div style={styles.modalFooter}>
                <button
                  type="button"
                  onClick={() => setRecordedModal(null)}
                  style={{ ...styles.submitButton, width: '100%' }}
                >
                  Done
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

function SummaryTile({ label, value, tone }) {
  return (
    <div style={styles.summaryTile}>
      <span style={styles.summaryLabel}>{label}</span>
      <span style={{ ...styles.summaryValue, ...(tone ? { color: tone } : {}) }}>{value}</span>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// MY SUBMISSIONS — Member/Mayor view of submitted collections
// ════════════════════════════════════════════════════════════
function MySubmissionsView({ actor, say }) {
  const [submissions, setSubmissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!actor?.uid) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const records = await listCollections({ recordedByUid: actor.uid });
      setSubmissions(records);
    } catch (error) {
      say('error', `Could not load your submissions: ${error.message}`);
    } finally {
      setLoading(false);
    }
  }, [actor?.uid, say]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div style={styles.formWrapper}>
        <p style={styles.helperText}>Loading your section submissions…</p>
      </div>
    );
  }

  if (submissions.length === 0) {
    return (
      <div style={styles.formWrapper}>
        <div style={styles.sectionHeaderRow}>
          <h3 style={styles.sectionTitle}>My Section Submissions</h3>
        </div>
        <p style={styles.helperText}>
          You have not submitted any section death aid collections yet. Go to the "Submit Collection"
          tab to file your section's contributions.
        </p>
      </div>
    );
  }

  return (
    <div style={styles.formWrapper}>
      <div style={styles.sectionHeaderRow}>
        <h3 style={styles.sectionTitle}>My Section Submissions</h3>
        <span style={styles.badge}>{submissions.length} Total</span>
      </div>
      <p style={styles.helperText}>
        Track the status of collections you submitted. Once physical cash is counted and received by
        an SSG officer, the status automatically updates from Pending to Confirmed.
      </p>

      <div style={{ marginTop: '1.25rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {submissions.map((sub) => {
          const isPending = sub.status === DEATH_AID_COLLECTION_STATUS.FOR_VERIFICATION;
          const isConfirmed = sub.status === DEATH_AID_COLLECTION_STATUS.CONFIRMED;
          const isDiscrepancy = sub.status === DEATH_AID_COLLECTION_STATUS.DISCREPANCY;
          const isDenied = sub.status === DEATH_AID_COLLECTION_STATUS.DENIED;

          return (
            <div key={sub.id || sub.collectionId} style={styles.submissionCard}>
              <div style={styles.reviewHeader}>
                <div>
                  <h4 style={styles.reviewTitle}>
                    {sub.section} · {sub.program}
                  </h4>
                  <p style={styles.muted}>
                    ID: <code style={{ color: T.accent, fontWeight: 'bold' }}>{sub.collectionId}</code> · Filed on {formatDate(sub.submittedAt)}
                  </p>
                </div>
                <div>
                  {isPending && (
                    <div style={styles.badgePendingAlert}>
                      <span style={styles.pulseDot} />
                      <span>PENDING OFFICER VERIFICATION</span>
                    </div>
                  )}
                  {isConfirmed && (
                    <div style={styles.statusPillBadge(T.success)}>
                      <HiCheckCircle style={{ fontSize: '1rem' }} />
                      <span>CONFIRMED & SETTLED</span>
                    </div>
                  )}
                  {isDiscrepancy && (
                    <div style={styles.statusPillBadge(T.warning)}>
                      <HiExclamation style={{ fontSize: '1rem' }} />
                      <span>DISCREPANCY NOTED</span>
                    </div>
                  )}
                  {isDenied && (
                    <div style={styles.statusPillBadge(T.error)}>
                      <HiXCircle style={{ fontSize: '1rem' }} />
                      <span>VOIDED / DENIED</span>
                    </div>
                  )}
                </div>
              </div>

              <div style={styles.summaryGrid}>
                <SummaryTile label="Beneficiaries Paid" value={`${sub.beneficiaryCount} / ${sub.enrolledCount}`} />
                <SummaryTile label="Reported Amount" value={peso(sub.collectedAmount)} tone={T.accent} />
                <SummaryTile
                  label="Remittance Status"
                  value={
                    isConfirmed
                      ? 'Verified'
                      : isDiscrepancy
                        ? `Recv: ${peso(sub.amountReceived)}`
                        : isDenied
                          ? 'Denied'
                          : 'Awaiting Officer'
                  }
                  tone={isConfirmed ? T.success : isDenied ? T.error : T.warning}
                />
              </div>

              {isPending && (
                <div style={styles.pendingHintCard}>
                  <HiInformationCircle style={{ fontSize: '1.2rem', color: T.warning, flexShrink: 0 }} />
                  <div>
                    <strong>Next Step:</strong> Bring the physical collected cash (
                    <strong>{peso(sub.collectedAmount)}</strong>) to the SSG Treasurer or Secretary for
                    verification and receipt confirmation.
                  </div>
                </div>
              )}

              {isDenied && sub.denialReason && (
                <div style={styles.deniedNoticeBox}>
                  <HiBan style={{ fontSize: '1.1rem', color: T.error, flexShrink: 0 }} />
                  <div>
                    <strong>Officer Denial Reason:</strong> {sub.denialReason}
                    {sub.denialNote && (
                      <div style={{ marginTop: '0.25rem', color: T.textMuted }}>
                        Note: "{sub.denialNote}"
                      </div>
                    )}
                  </div>
                </div>
              )}

              {isConfirmed && sub.confirmedByName && (
                <div style={styles.confirmedNoticeBox}>
                  <HiCheckCircle style={{ fontSize: '1.1rem', color: T.success, flexShrink: 0 }} />
                  <div>
                    Verified and confirmed by <strong>{sub.confirmedByName}</strong> on{' '}
                    {formatDate(sub.confirmedAt)}.
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// PENDING VERIFICATION
// ════════════════════════════════════════════════════════════
const DENIAL_REASONS = [
  'Student input mistake: Incorrect number of paying students / beneficiaries',
  'Student input mistake: Wrong section or academic program selected',
  'Student input mistake: Duplicate entry (already filed earlier)',
  'Student input mistake: Incorrect contribution rate entered',
  'Cash not remitted: Student / mayor cancelled or withdrew handover',
  'Calculation or clerical error by collector',
  'Other student input mistake (please specify below)',
];

function PendingView({ actor, say }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [amounts, setAmounts] = useState({});
  const [notes, setNotes] = useState({});
  const [formErrors, setFormErrors] = useState({});
  const [busyId, setBusyId] = useState('');
  const [doubleCheckTarget, setDoubleCheckTarget] = useState(null);
  const [doubleCheckConfirmed, setDoubleCheckConfirmed] = useState(false);
  const inputRefs = useRef({});

  // Deny / Disclose state for student input mistakes
  const [denyTarget, setDenyTarget] = useState(null);
  const [denyReason, setDenyReason] = useState(DENIAL_REASONS[0]);
  const [denyCustomReason, setDenyCustomReason] = useState('');
  const [denyNote, setDenyNote] = useState('');
  const [denyError, setDenyError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRows(await listPendingCollections());
    } catch (error) {
      say('error', `Could not load pending collections: ${error.message}`);
    } finally {
      setLoading(false);
    }
  }, [say]);

  useEffect(() => {
    load();
  }, [load]);

  // Form Validation & Double-Check initiator
  const handleInitiateRemittance = (record) => {
    const rawVal = amounts[record.collectionId];

    // Concept: Form validation / required-field check
    // If blank or empty, warn or remind the user to fill up the form
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
      setFormErrors((prev) => ({
        ...prev,
        [record.collectionId]: 'Please fill up the form: enter the amount received in cash before remitting.',
      }));
      say('error', 'Please fill up the form: Enter the received remittance amount.');
      if (inputRefs.current[record.collectionId]) {
        inputRefs.current[record.collectionId].focus();
      }
      return;
    }

    const rec = Number(rawVal);
    if (!Number.isFinite(rec) || rec < 0) {
      setFormErrors((prev) => ({
        ...prev,
        [record.collectionId]: 'Please enter a valid amount (₱0.00 or higher).',
      }));
      say('error', 'Please fill up the form with a valid number.');
      if (inputRefs.current[record.collectionId]) {
        inputRefs.current[record.collectionId].focus();
      }
      return;
    }

    if (record.recordedByUid === actor.uid) {
      say('error', 'Segregation of duties: You recorded this collection, so another officer must verify and accept it.');
      return;
    }

    // Form is complete and valid: clear errors and open Double-Check Indicator Modal
    setFormErrors((prev) => ({ ...prev, [record.collectionId]: '' }));
    setDoubleCheckConfirmed(false);
    setDoubleCheckTarget(record);
  };

  // Final confirmation inside Double-Check modal
  const handleConfirmDoubleCheck = async () => {
    if (!doubleCheckTarget) return;
    const record = doubleCheckTarget;
    setBusyId(record.collectionId);
    try {
      const result = await recordRemittance({
        collectionId: record.collectionId,
        amountReceived: Number(amounts[record.collectionId]),
        officer: actor,
        note: notes[record.collectionId] || '',
      });
      say(
        result.status === DEATH_AID_REMITTANCE_STATUS.CONFIRMED ? 'success' : 'error',
        result.status === DEATH_AID_REMITTANCE_STATUS.CONFIRMED
          ? `${record.collectionId} confirmed — ${peso(result.reportedAmount)} reported and received.`
          : `${record.collectionId} flagged: reported ${peso(result.reportedAmount)}, received ${peso(result.amountReceived)} (${result.difference > 0 ? '+' : ''}${peso(result.difference)}).`
      );
      setDoubleCheckTarget(null);
      await load();
    } catch (error) {
      say('error', error.message);
    } finally {
      setBusyId('');
    }
  };

  // Deny / Disclose handlers
  const handleInitiateDeny = (record) => {
    setDenyTarget(record);
    setDenyReason(DENIAL_REASONS[0]);
    setDenyCustomReason('');
    setDenyNote('');
    setDenyError('');
  };

  const handleConfirmDeny = async () => {
    if (!denyTarget) return;

    const finalReason = denyReason.startsWith('Other')
      ? denyCustomReason.trim()
      : denyReason.trim();

    if (!finalReason) {
      setDenyError('Please enter a specific reason for denying / disclosing this remittance.');
      return;
    }

    setBusyId(denyTarget.collectionId);
    try {
      await denyRemittance({
        collectionId: denyTarget.collectionId,
        officer: actor,
        reason: finalReason,
        note: denyNote.trim(),
      });
      say(
        'info',
        `Remittance for ${denyTarget.collectionId} (${denyTarget.section}) was denied / disclosed: "${finalReason}". This record is marked as voided.`
      );
      setDenyTarget(null);
      await load();
    } catch (error) {
      say('error', `Could not deny remittance: ${error.message}`);
    } finally {
      setBusyId('');
    }
  };

  if (loading) return <Loading label="Loading pending collections…" />;

  const modalReceived = doubleCheckTarget ? Number(amounts[doubleCheckTarget.collectionId] || 0) : 0;
  const modalDiff = doubleCheckTarget
    ? Math.round((modalReceived - doubleCheckTarget.collectedAmount) * 100) / 100
    : 0;

  return (
    <div style={styles.formWrapper}>
      <div style={styles.sectionHeaderRow}>
        <h3 style={styles.sectionTitle}>Pending Verification</h3>
        {rows.length > 0 && (
          <span style={styles.pendingHeaderBadge} title={`${rows.length} pending collections`}>
            <span style={styles.pulseDot} />
            {rows.length} Awaiting Remittance
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        <p style={styles.helperText}>No collections are waiting for a remittance.</p>
      ) : (
        rows.map((c) => {
          const rec = Number(amounts[c.collectionId]);
          const diff = Number.isFinite(rec) ? Math.round((rec - c.collectedAmount) * 100) / 100 : null;
          const hasError = !!formErrors[c.collectionId];

          return (
            <div key={c.collectionId} style={styles.reviewCard}>
              <div style={styles.reviewHeader}>
                <div>
                  <strong style={styles.reviewTitle}>
                    {c.collectionId} — {c.section}
                  </strong>
                  <p style={styles.helperText}>
                    {c.program} · recorded by {c.recordedByName} · {formatDate(c.submittedAt)}
                  </p>
                  <p style={styles.helperText}>
                    {c.beneficiaryCount} of {c.enrolledCount} paid · {c.debtCount} owing (
                    {c.unidentifiedDebtCount || 0} unidentified) · brought in by{' '}
                    {c.submittedByName || 'Not specified'}
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  {c.isPlaceholderSection && (
                    <span style={statusPill('warning')}>Placeholder Section</span>
                  )}
                  <span style={styles.badgePendingAlert}>
                    <span style={styles.pulseDot} />
                    Pending Remittance
                  </span>
                  <StatusBadge status={c.status} />
                </div>
              </div>

              <div style={styles.moneyRow}>
                <div style={styles.moneyBox}>
                  <span style={styles.summaryLabel}>Reported</span>
                  <span style={styles.moneyValue}>{peso(c.collectedAmount)}</span>
                </div>
                <div style={styles.moneyBox}>
                  <span style={styles.summaryLabel}>
                    Received <span style={{ color: T.error }}>*</span>
                  </span>
                  <input
                    ref={(el) => (inputRefs.current[c.collectionId] = el)}
                    type="number"
                    min="0"
                    step="0.01"
                    value={amounts[c.collectionId] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAmounts((p) => ({ ...p, [c.collectionId]: val }));
                      if (formErrors[c.collectionId] && val.trim() !== '') {
                        setFormErrors((p) => ({ ...p, [c.collectionId]: '' }));
                      }
                    }}
                    placeholder="0.00 (Required)"
                    style={hasError ? styles.inputError : styles.input}
                  />
                </div>
                <div style={styles.moneyBox}>
                  <span style={styles.summaryLabel}>Difference</span>
                  <span style={{ ...styles.moneyValue, color: diff === 0 ? T.success : T.warning }}>
                    {diff === null ? '—' : `${diff > 0 ? '+' : ''}${peso(diff)}`}
                  </span>
                </div>
              </div>

              {/* Form Validation Warning Notice if Blank / Incomplete */}
              {hasError && (
                <div style={styles.inlineWarningAlert}>
                  <HiExclamation style={{ fontSize: '1.25rem', color: T.error, flexShrink: 0 }} />
                  <div>
                    <strong>Fill up the form:</strong> {formErrors[c.collectionId]}
                  </div>
                </div>
              )}

              <div style={styles.formGroup}>
                <label style={styles.label}>Note (optional)</label>
                <input
                  type="text"
                  value={notes[c.collectionId] ?? ''}
                  onChange={(e) => setNotes((p) => ({ ...p, [c.collectionId]: e.target.value }))}
                  placeholder="Reason or physical receipt reference"
                  style={styles.input}
                />
              </div>

              <div style={styles.buttonGroup}>
                <button
                  type="button"
                  onClick={() => handleInitiateRemittance(c)}
                  disabled={busyId === c.collectionId}
                  style={styles.verifyButton}
                  title="Double-check and accept remittance"
                >
                  <HiClipboardCheck style={{ fontSize: '1.1rem', marginRight: '0.4rem', verticalAlign: 'middle' }} />
                  {busyId === c.collectionId ? 'Recording…' : 'Accept Remittance'}
                </button>

                <button
                  type="button"
                  onClick={() => handleInitiateDeny(c)}
                  disabled={busyId === c.collectionId}
                  style={styles.denyButton}
                  title="Deny or disclose remittance due to student input mistakes"
                >
                  <HiBan style={{ fontSize: '1.05rem', marginRight: '0.35rem', verticalAlign: 'middle' }} />
                  Deny / Disclose
                </button>

                {c.recordedByUid === actor.uid && (
                  <span style={styles.warningInline}>
                    🔒 You recorded this one, so another officer must accept the remittance.
                  </span>
                )}
              </div>
            </div>
          );
        })
      )}

      {/* ── DOUBLE-CHECK REMITTANCE MODAL ── */}
      {doubleCheckTarget &&
        createPortal(
          <div style={styles.modalBackdrop} onClick={() => setDoubleCheckTarget(null)}>
            <div
              style={styles.modalCard}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="double-check-title"
            >
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitleRow}>
                    <HiClipboardCheck style={{ fontSize: '1.4rem', color: T.accent }} />
                    <h4 id="double-check-title" style={styles.modalTitle}>
                      Double-Check Remittance
                    </h4>
                  </div>
                  <p style={styles.modalSubtitle}>
                    Carefully double-check the physical cash against the reported amount before finalizing.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDoubleCheckTarget(null)}
                  style={styles.modalCloseBtn}
                  aria-label="Close"
                >
                  <HiX />
                </button>
              </div>

              <div style={styles.modalBody}>
                {/* Section Details */}
                <div style={styles.modalSectionBanner}>
                  <h5 style={styles.modalSectionTitle}>
                    {doubleCheckTarget.section} · {doubleCheckTarget.program}
                  </h5>
                  <p style={styles.modalSectionMeta}>
                    Collection ID: <strong>{doubleCheckTarget.collectionId}</strong> | Brought in by:{' '}
                    <strong>{doubleCheckTarget.submittedByName || 'Not specified'}</strong>
                  </p>
                </div>

                {/* Financial Double-Check Breakdown */}
                <div style={styles.modalCompareGrid}>
                  <div style={styles.modalCompareBox}>
                    <span style={styles.modalCompareLabel}>Reported Collection</span>
                    <span style={styles.modalCompareValue}>{peso(doubleCheckTarget.collectedAmount)}</span>
                    <span style={styles.modalCompareSub}>
                      {doubleCheckTarget.beneficiaryCount} student(s) paid
                    </span>
                  </div>

                  <div style={styles.modalCompareBox}>
                    <span style={styles.modalCompareLabel}>Cash Received</span>
                    <span style={{ ...styles.modalCompareValue, color: T.accent }}>
                      {peso(modalReceived)}
                    </span>
                    <span style={styles.modalCompareSub}>Physically counted</span>
                  </div>
                </div>

                {/* Double Check Match or Discrepancy Indicator */}
                <div style={styles.modalIndicatorBox(modalDiff === 0 ? 'success' : 'warning')}>
                  <div style={styles.modalIndicatorTitle(modalDiff === 0 ? 'success' : 'warning')}>
                    {modalDiff === 0 ? (
                      <>
                        <HiCheckCircle style={{ fontSize: '1.25rem' }} />
                        <span>Balanced — Exact Match (₱0.00 difference)</span>
                      </>
                    ) : (
                      <>
                        <HiExclamation style={{ fontSize: '1.25rem' }} />
                        <span>
                          Discrepancy Detected:{' '}
                          {modalDiff > 0 ? `+${peso(modalDiff)} (Surplus)` : `-${peso(Math.abs(modalDiff))} (Shortage)`}
                        </span>
                      </>
                    )}
                  </div>
                  <p style={styles.modalIndicatorDesc}>
                    {modalDiff === 0
                      ? 'The cash counted matches the reported amount. This collection will be officially confirmed.'
                      : 'The cash counted does NOT match what was reported. This will be flagged under Discrepancies and permanently recorded in the audit trail.'}
                  </p>
                </div>

                {/* Remittance Note */}
                {notes[doubleCheckTarget.collectionId] && (
                  <div style={styles.modalNoteBox}>
                    <span style={styles.modalCompareLabel}>Remittance Note</span>
                    <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.85rem', color: T.text }}>
                      "{notes[doubleCheckTarget.collectionId]}"
                    </p>
                  </div>
                )}

                {/* Officer Audit Footnote */}
                <p style={{ margin: 0, fontSize: '0.78rem', color: T.textMuted }}>
                  Verifying Officer: <strong>{actor.name}</strong> ({actor.role})
                </p>

                {/* Double-Check Confirmation Checkbox Gate */}
                <label style={styles.modalDoubleCheckContainer}>
                  <input
                    type="checkbox"
                    id="double-check-confirm-input"
                    checked={doubleCheckConfirmed}
                    onChange={(e) => setDoubleCheckConfirmed(e.target.checked)}
                    style={styles.modalDoubleCheckCheckbox}
                  />
                  <div style={styles.modalDoubleCheckText}>
                    <strong>Double-Check Confirmation:</strong> I confirm that I have physically counted{' '}
                    <strong>{peso(modalReceived)}</strong> in cash for section{' '}
                    <strong>{doubleCheckTarget.section}</strong> and verified this remittance.
                  </div>
                </label>
              </div>

              <div style={styles.modalFooter}>
                <button
                  type="button"
                  onClick={() => setDoubleCheckTarget(null)}
                  style={styles.secondaryButton}
                >
                  Cancel / Edit Form
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDoubleCheck}
                  disabled={!doubleCheckConfirmed || busyId === doubleCheckTarget.collectionId}
                  style={{
                    ...styles.verifyButton,
                    ...(!doubleCheckConfirmed ? styles.disabled : {}),
                  }}
                >
                  <HiCheck style={{ fontSize: '1.1rem', marginRight: '0.3rem', verticalAlign: 'middle' }} />
                  {busyId === doubleCheckTarget.collectionId ? 'Recording…' : 'Confirm & Record Remittance'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ── DENY / DISCLOSE REMITTANCE MODAL ── */}
      {denyTarget &&
        createPortal(
          <div style={styles.modalBackdrop} onClick={() => setDenyTarget(null)}>
            <div
              style={styles.modalCard}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-modal="true"
              aria-labelledby="deny-modal-title"
            >
              <div style={styles.modalHeader}>
                <div>
                  <div style={styles.modalTitleRow}>
                    <HiBan style={{ fontSize: '1.4rem', color: T.error }} />
                    <h4 id="deny-modal-title" style={{ ...styles.modalTitle, color: T.error }}>
                      Deny / Disclose Remittance
                    </h4>
                  </div>
                  <p style={styles.modalSubtitle}>
                    Disclose student input mistakes or void erroneous filings so they do not corrupt debt balances.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDenyTarget(null)}
                  style={styles.modalCloseBtn}
                  aria-label="Close"
                >
                  <HiX />
                </button>
              </div>

              <div style={styles.modalBody}>
                {/* Record Summary */}
                <div style={styles.modalSectionBanner}>
                  <h5 style={styles.modalSectionTitle}>
                    {denyTarget.section} · {denyTarget.program}
                  </h5>
                  <p style={styles.modalSectionMeta}>
                    Collection ID: <strong>{denyTarget.collectionId}</strong> | Reported Amount:{' '}
                    <strong>{peso(denyTarget.collectedAmount)}</strong> ({denyTarget.beneficiaryCount} of{' '}
                    {denyTarget.enrolledCount} students)
                  </p>
                  <p style={{ ...styles.modalSectionMeta, marginTop: '0.2rem' }}>
                    Brought in by: <strong>{denyTarget.submittedByName || 'Not specified'}</strong> | Recorded by:{' '}
                    <strong>{denyTarget.recordedByName}</strong>
                  </p>
                </div>

                {/* Reason Selector */}
                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    Reason for Denial / Disclosure <span style={{ color: T.error }}>*</span>
                  </label>
                  <select
                    value={denyReason}
                    onChange={(e) => {
                      setDenyReason(e.target.value);
                      if (denyError) setDenyError('');
                    }}
                    style={styles.select}
                  >
                    {DENIAL_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Custom reason input if "Other" */}
                {denyReason.startsWith('Other') && (
                  <div style={styles.formGroup}>
                    <label style={styles.label}>
                      Specify Student Input Mistake <span style={{ color: T.error }}>*</span>
                    </label>
                    <input
                      type="text"
                      value={denyCustomReason}
                      onChange={(e) => {
                        setDenyCustomReason(e.target.value);
                        if (denyError) setDenyError('');
                      }}
                      placeholder="e.g. Student typed 40 beneficiaries instead of 30"
                      style={denyError ? styles.inputError : styles.input}
                      autoFocus
                    />
                  </div>
                )}

                {/* Error Notice */}
                {denyError && (
                  <div style={styles.inlineWarningAlert}>
                    <HiExclamation style={{ fontSize: '1.2rem', color: T.error, flexShrink: 0 }} />
                    <div>{denyError}</div>
                  </div>
                )}

                {/* Additional Remarks */}
                <div style={styles.formGroup}>
                  <label style={styles.label}>Additional Remarks / Note for Audit Trail (Optional)</label>
                  <textarea
                    rows={2}
                    value={denyNote}
                    onChange={(e) => setDenyNote(e.target.value)}
                    placeholder="e.g. Confirmed with Mayor; instructed to file new submission with corrected roster count."
                    style={{ ...styles.input, resize: 'vertical', fontFamily: 'inherit' }}
                  />
                </div>

                {/* Explanatory Notice */}
                <div style={styles.denyNoticeCard}>
                  <HiInformationCircle style={{ fontSize: '1.3rem', color: T.textSoft, flexShrink: 0 }} />
                  <p style={{ margin: 0, fontSize: '0.8rem', color: T.textSoft, lineHeight: 1.45 }}>
                    <strong>How this works:</strong> Denying this remittance marks the collection as <strong>VOIDED</strong>. It will be excluded from the section's outstanding debt balance, correcting the student's input mistake, and permanently logged in the audit trail.
                  </p>
                </div>
              </div>

              <div style={styles.modalFooter}>
                <button
                  type="button"
                  onClick={() => setDenyTarget(null)}
                  style={styles.secondaryButton}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeny}
                  disabled={busyId === denyTarget.collectionId}
                  style={{
                    ...styles.denyConfirmButton,
                    ...(busyId === denyTarget.collectionId ? styles.disabled : {}),
                  }}
                >
                  <HiBan style={{ fontSize: '1.1rem', marginRight: '0.35rem', verticalAlign: 'middle' }} />
                  {busyId === denyTarget.collectionId ? 'Denying…' : 'Confirm Denial / Void'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════
function StatusListView({ status, title, empty, say, actor = null, isManager = false }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [revokeTarget, setRevokeTarget] = useState(null); // { record, nextStatus }
  const [revokeReason, setRevokeReason] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (!isManager && !actor?.uid) {
        setRows([]);
        return;
      }
      const list = await listCollections({
        status,
        recordedByUid: isManager ? undefined : actor.uid,
      });
      setRows(list);
    } catch (error) {
      say('error', `Could not load: ${error.message}`);
    } finally {
      setLoading(false);
    }
  }, [status, say, isManager, actor?.uid]);

  useEffect(() => {
    load();
  }, [load]);

  const canModifyVerification =
    isManager &&
    (status === DEATH_AID_COLLECTION_STATUS.CONFIRMED ||
      status === DEATH_AID_COLLECTION_STATUS.DISCREPANCY);

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    const { record, nextStatus } = revokeTarget;
    if (!revokeReason.trim()) {
      say('error', 'Please enter a reason before modifying verification.');
      return;
    }
    setBusyId(record.collectionId);
    try {
      await revokeCollectionVerification({
        collectionId: record.collectionId,
        officer: actor,
        reason: revokeReason.trim(),
        nextStatus,
      });
      say(
        'info',
        nextStatus === DEATH_AID_COLLECTION_STATUS.DENIED
          ? `${record.collectionId} verification revoked and collection voided/denied.`
          : `${record.collectionId} verification removed and returned to Pending Verification.`
      );
      setRevokeTarget(null);
      setRevokeReason('');
      await load();
    } catch (error) {
      say('error', error.message);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div style={styles.formWrapper}>
      <h3 style={styles.sectionTitle}>{title}</h3>
      <CollectionTable
        rows={rows}
        loading={loading}
        empty={empty || 'Nothing here yet.'}
        showDebts
        renderActions={
          canModifyVerification
            ? (c) => (
              <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  style={styles.secondaryButton}
                  disabled={busyId === c.collectionId}
                  onClick={() => {
                    setRevokeReason('');
                    setRevokeTarget({
                      record: c,
                      nextStatus: DEATH_AID_COLLECTION_STATUS.FOR_VERIFICATION,
                    });
                  }}
                >
                  Remove Verification
                </button>
                <button
                  type="button"
                  style={styles.denyButton}
                  disabled={busyId === c.collectionId}
                  onClick={() => {
                    setRevokeReason('');
                    setRevokeTarget({
                      record: c,
                      nextStatus: DEATH_AID_COLLECTION_STATUS.DENIED,
                    });
                  }}
                >
                  Deny / Void
                </button>
              </div>
            )
            : null
        }
      />

      {revokeTarget &&
        createPortal(
          <div
            style={styles.modalBackdrop}
            onClick={() => !busyId && setRevokeTarget(null)}
            role="dialog"
            aria-modal="true"
            aria-label="Modify collection verification"
          >
            <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
              <div style={styles.modalHeader}>
                <div>
                  <h4 style={styles.modalTitle}>
                    {revokeTarget.nextStatus === DEATH_AID_COLLECTION_STATUS.DENIED
                      ? 'Deny / Void Verified Collection'
                      : 'Remove Verification'}
                  </h4>
                  <p style={styles.modalSubtitle}>
                    {revokeTarget.record.collectionId} — {revokeTarget.record.section} ({peso(revokeTarget.record.collectedAmount)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRevokeTarget(null)}
                  style={styles.modalCloseBtn}
                  aria-label="Close"
                >
                  <HiX />
                </button>
              </div>
              <div style={styles.modalBody}>
                <p style={styles.helperText}>
                  {revokeTarget.nextStatus === DEATH_AID_COLLECTION_STATUS.DENIED
                    ? 'This will revoke the remittance verification and mark the collection Denied / Voided (excluded from beneficiary totals and outstanding balances). An audit log entry will be recorded.'
                    : 'This will remove verification and return the collection to Pending Verification so it can be re-counted and re-verified. An audit log entry will be recorded.'}
                </p>
                <div style={styles.formGroup}>
                  <label style={styles.label}>
                    Reason <span style={{ color: T.error }}>*</span>
                  </label>
                  <input
                    type="text"
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    placeholder="e.g. Wrong cash count verified, needs recount"
                    style={styles.input}
                  />
                </div>
              </div>
              <div style={styles.modalFooter}>
                <button
                  type="button"
                  onClick={() => setRevokeTarget(null)}
                  style={styles.secondaryButton}
                  disabled={!!busyId}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmRevoke}
                  disabled={!revokeReason.trim() || !!busyId}
                  style={
                    revokeTarget.nextStatus === DEATH_AID_COLLECTION_STATUS.DENIED
                      ? { ...styles.denyConfirmButton, ...(!revokeReason.trim() || busyId ? styles.disabled : {}) }
                      : { ...styles.verifyButton, ...(!revokeReason.trim() || busyId ? styles.disabled : {}) }
                  }
                >
                  {busyId
                    ? 'Saving…'
                    : revokeTarget.nextStatus === DEATH_AID_COLLECTION_STATUS.DENIED
                      ? 'Confirm Deny / Void'
                      : 'Confirm Remove Verification'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}

function DiscrepancyView({ say, actor = null, isManager = false }) {
  return (
    <StatusListView
      status={DEATH_AID_COLLECTION_STATUS.DISCREPANCY}
      title="Discrepancies"
      empty="No discrepancies — reported and received always match."
      say={say}
      actor={actor}
      isManager={isManager}
    />
  );
}

// ════════════════════════════════════════════════════════════
// OUTSTANDING — replace semantics: latest filing per section
// ════════════════════════════════════════════════════════════
function OutstandingView({ say }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState('');
  const [draft, setDraft] = useState([]);
  const { currentUser, userRole, userName } = useAuth();

  const actor = {
    uid: currentUser?.uid,
    name: userName || currentUser?.displayName || 'Unknown',
    role: userRole,
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = computeOutstanding(await listCollections());
        if (alive) setRows(list);
      } catch (error) {
        if (alive) say('error', `Could not compute outstanding: ${error.message}`);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [say]);

  const totalStudents = rows.reduce((s, r) => s + r.debtCount, 0);
  const totalAmount = rows.reduce((s, r) => s + r.debtAmount, 0);

  const startEdit = (row) => {
    setEditing(row.collectionId);
    setDraft(
      Array.from({ length: row.debtCount }, (_, i) =>
        row.debtRecords[i] || {
          studentName: '',
          debtType: DEATH_AID_DEBT_TYPES.ANONYMOUS,
          note: '',
        }
      )
    );
  };

  const saveEdit = async (collectionId) => {
    try {
      await attachDebtDetails({ collectionId, debtRecords: draft, actor });
      say('success', 'Debtor names recorded. The timestamp was added automatically.');
      setEditing('');
      setRows(computeOutstanding(await listCollections()));
    } catch (error) {
      say('error', error.message);
    }
  };

  return (
    <div style={styles.formWrapper}>
      <h3 style={styles.sectionTitle}>Outstanding Contributions</h3>

      <div style={styles.summaryGrid}>
        <SummaryTile label="Sections" value={String(rows.length)} />
        <SummaryTile label="Students Owing" value={String(totalStudents)} tone={T.warning} />
        <SummaryTile label="Outstanding" value={peso(totalAmount)} />
      </div>

      <p style={styles.helperText}>
        The most recent collection for each section is the current balance. Earlier collections are
        kept in the audit trail.
      </p>

      {loading ? (
        <p style={styles.helperText}>Loading…</p>
      ) : rows.length === 0 ? (
        <p style={styles.helperText}>Nothing outstanding.</p>
      ) : (
        rows.map((r) => (
          <div key={r.sectionKey} style={styles.reviewCard}>
            <div style={styles.reviewHeader}>
              <div>
                <strong style={styles.reviewTitle}>{r.section}</strong>
                <p style={styles.helperText}>
                  {r.program} · {r.collectionId} · {formatDate(r.recordedAt)}
                </p>
              </div>
              <span style={styles.badgeWarning}>
                {r.debtCount} owing · {peso(r.debtAmount)}
              </span>
            </div>

            {r.debtCount === 0 ? (
              <p style={styles.helperText}>This section is fully paid.</p>
            ) : editing === r.collectionId ? (
              <>
                <div style={styles.tableWrapper}>
                  <table style={styles.table}>
                    <thead>
                      <tr style={styles.tableHeaderRow}>
                        <th style={styles.tableHeader}>Student</th>
                        <th style={styles.tableHeader}>Reason</th>
                        <th style={styles.tableHeader}>Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.map((row, i) => (
                        <tr key={i} style={styles.tableRow}>
                          <td style={styles.tableCell}>
                            <input
                              type="text"
                              value={row.studentName}
                              disabled={row.debtType !== DEATH_AID_DEBT_TYPES.NAMED}
                              onChange={(e) =>
                                setDraft((p) =>
                                  p.map((r2, idx) => (idx === i ? { ...r2, studentName: e.target.value } : r2))
                                )
                              }
                              placeholder="Unknown"
                              style={styles.input}
                            />
                          </td>
                          <td style={styles.tableCell}>
                            <select
                              value={row.debtType}
                              onChange={(e) =>
                                setDraft((p) =>
                                  p.map((r2, idx) => (idx === i ? { ...r2, debtType: e.target.value } : r2))
                                )
                              }
                              style={styles.select}
                            >
                              {Object.entries(DEATH_AID_DEBT_TYPE_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td style={styles.tableCell}>
                            <input
                              type="text"
                              value={row.note}
                              onChange={(e) =>
                                setDraft((p) => p.map((r2, idx) => (idx === i ? { ...r2, note: e.target.value } : r2)))
                              }
                              placeholder="optional"
                              style={styles.input}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div style={styles.buttonGroup}>
                  <button type="button" onClick={() => saveEdit(r.collectionId)} style={styles.verifyButton}>
                    Save names
                  </button>
                  <button type="button" onClick={() => setEditing('')} style={styles.secondaryButton}>
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                {r.debtRecords.length === 0 ? (
                  <p style={styles.helperText}>
                    {r.debtCount} student(s) owing, none identified yet.
                  </p>
                ) : (
                  <div style={styles.tableWrapper}>
                    <table style={styles.table}>
                      <thead>
                        <tr style={styles.tableHeaderRow}>
                          <th style={styles.tableHeader}>Student</th>
                          <th style={styles.tableHeader}>Reason</th>
                          <th style={styles.tableHeader}>Balance</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.debtRecords.map((d, i) => (
                          <tr key={i} style={styles.tableRow}>
                            <td style={styles.tableCell}>{d.studentName || '—'}</td>
                            <td style={styles.tableCell}>
                              {DEATH_AID_DEBT_TYPE_LABELS[d.debtType] || d.debtType}
                              {d.note ? ` (${d.note})` : ''}
                            </td>
                            <td style={styles.tableCell}>{peso(d.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {r.unidentifiedCount > 0 && (
                  <p style={styles.helperText}>
                    {r.unidentifiedCount} of {r.debtCount} not identified yet.
                  </p>
                )}
                <div style={styles.buttonGroup}>
                  <button type="button" onClick={() => startEdit(r)} style={styles.secondaryButton}>
                    Add or correct names
                  </button>
                </div>
              </>
            )}
          </div>
        ))
      )}
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// AUDIT
// ════════════════════════════════════════════════════════════
function AuditView({ say }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const list = await listAuditLog();
        if (alive) setRows(list);
      } catch (error) {
        if (alive) say('error', `Could not load the audit trail: ${error.message}`);
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [say]);

  const ids = Array.from(new Set(rows.map((r) => r.collectionId))).filter(Boolean);
  const visible = filter ? rows.filter((r) => r.collectionId === filter) : rows;

  return (
    <div style={styles.formWrapper}>
      <h3 style={styles.sectionTitle}>Audit Trail</h3>

      <div style={styles.formGroup}>
        <label style={styles.label}>Filter by Collection ID</label>
        <select value={filter} onChange={(e) => setFilter(e.target.value)} style={styles.select}>
          <option value="">All collections</option>
          {ids.map((id) => (
            <option key={id} value={id}>
              {id}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <p style={styles.helperText}>Loading…</p>
      ) : visible.length === 0 ? (
        <p style={styles.helperText}>No audit entries yet.</p>
      ) : (
        <div style={styles.tableWrapper}>
          <table style={styles.table}>
            <thead>
              <tr style={styles.tableHeaderRow}>
                <th style={styles.tableHeader}>Collection</th>
                <th style={styles.tableHeader}>Action</th>
                <th style={styles.tableHeader}>Who</th>
                <th style={styles.tableHeader}>When</th>
                <th style={styles.tableHeader}>Collected</th>
                <th style={styles.tableHeader}>Received / Distributed</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => (
                <tr key={a.id} style={styles.tableRow}>
                  <td style={styles.tableCell}>{a.collectionId}</td>
                  <td style={styles.tableCell}>
                    <div>{String(a.action).replace(/_/g, ' ')}</div>
                    {a.action === 'beneficiary_aid_released' && a.recipientName && (
                      <div style={styles.muted}>
                        To: <strong>{a.recipientName}</strong>
                        {a.releaseReferenceNo ? ` · Ref: ${a.releaseReferenceNo}` : ''}
                      </div>
                    )}
                  </td>
                  <td style={styles.tableCell}>
                    {a.actorName} <span style={styles.muted}>({a.actorRole})</span>
                  </td>
                  <td style={styles.tableCell}>{formatDate(a.at)}</td>
                  <td style={styles.tableCell}>
                    {a.collectedAmount === undefined ? '—' : peso(a.collectedAmount)}
                  </td>
                  <td style={styles.tableCell}>
                    {a.action === 'beneficiary_aid_released' && a.releasedAmount !== undefined
                      ? `Released ${peso(a.releasedAmount)}`
                      : a.amountReceived === undefined
                        ? '—'
                        : peso(a.amountReceived)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CollectionTable({ rows, loading, empty, showDebts = false, renderActions = null }) {
  if (loading) return <p style={styles.helperText}>Loading…</p>;
  if (rows.length === 0) return <p style={styles.helperText}>{empty}</p>;

  return (
    <div style={styles.tableWrapper}>
      <table style={styles.table}>
        <thead>
          <tr style={styles.tableHeaderRow}>
            <th style={styles.tableHeader}>Collection</th>
            <th style={styles.tableHeader}>Section</th>
            <th style={styles.tableHeader}>Recorded</th>
            <th style={styles.tableHeader}>Beneficiaries</th>
            <th style={styles.tableHeader}>Collected</th>
            {showDebts && <th style={styles.tableHeader}>Owing</th>}
            <th style={styles.tableHeader}>Received</th>
            <th style={styles.tableHeader}>Status</th>
            {renderActions && <th style={styles.tableHeader}>Actions</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.collectionId} style={styles.tableRow}>
              <td style={styles.tableCell}>
                <strong>{c.collectionId}</strong>
                {c.beneficiaryStudentName && (
                  <div style={styles.muted}>
                    For: {c.beneficiaryStudentName}
                    {c.affectedPersonName && c.affectedPersonName !== c.beneficiaryStudentName
                      ? ` (${c.affectedPersonName})`
                      : ''}
                    {c.aidType ? ` · ${c.aidType === 'technocare' ? 'TechnoCare' : 'Death Aid'}` : ''}
                  </div>
                )}
                {c.denialReason && (
                  <div style={styles.denialReasonNote}>
                    <span style={{ fontWeight: 700, color: T.error }}>Denied:</span> {c.denialReason}
                    {c.denialNote && <span style={styles.muted}> ({c.denialNote})</span>}
                    {c.deniedByName && <span style={styles.muted}> · by {c.deniedByName}</span>}
                  </div>
                )}
              </td>
              <td style={styles.tableCell}>
                <div>{c.section}</div>
                {c.isPlaceholderSection && (
                  <span style={{ ...statusPill('warning'), marginTop: '0.2rem', display: 'inline-block' }}>
                    Placeholder
                  </span>
                )}
              </td>
              <td style={styles.tableCell}>{formatDate(c.submittedAt)}</td>
              <td style={styles.tableCell}>
                {c.beneficiaryCount}/{c.enrolledCount}
              </td>
              <td style={styles.tableCell}>{peso(c.collectedAmount)}</td>
              {showDebts && (
                <td style={styles.tableCell}>
                  {c.debtCount} · {peso(c.debtAmount)}
                </td>
              )}
              <td style={styles.tableCell}>
                {c.amountReceived === null || c.amountReceived === undefined ? '—' : peso(c.amountReceived)}
              </td>
              <td style={styles.tableCell}>
                <StatusBadge status={c.status} />
              </td>
              {renderActions && <td style={styles.tableCell}>{renderActions(c)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function StatusBadge({ status }) {
  const label = DEATH_AID_STATUS_LABELS[status] || String(status).replace(/_/g, ' ');
  const tone =
    status === DEATH_AID_COLLECTION_STATUS.CONFIRMED
      ? 'success'
      : status === DEATH_AID_COLLECTION_STATUS.DISCREPANCY
        ? 'warning'
        : status === DEATH_AID_COLLECTION_STATUS.DENIED
          ? 'error'
          : 'info';
  return <span style={statusPill(tone)}>{label}</span>;
}

function Loading({ label }) {
  return (
    <div style={styles.formWrapper}>
      <p style={styles.helperText}>{label}</p>
    </div>
  );
}

// ════════════════════════════════════════════════════════════
// Styles
//
// Built from the shared theme tokens instead of fixed hex values, so this
// screen re-colours itself the moment the theme changes. Only tokens defined by
// all three themes are referenced — see utils/themeStyles.js.
// ════════════════════════════════════════════════════════════
const styles = {
  container: S.page,
  header: { marginBottom: '1.5rem' },
  headerTopRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.8rem',
    marginBottom: '0.3rem',
  },
  mainTitle: S.heading,
  headerSubtitle: S.subheading,
  headerPendingPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.45rem',
    padding: '0.35rem 0.85rem',
    borderRadius: '9999px',
    fontSize: '0.74rem',
    fontWeight: '800',
    letterSpacing: '0.04em',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
    color: T.warning,
    border: `1px solid ${T.warning}`,
  },
  headerSettledPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    padding: '0.35rem 0.85rem',
    borderRadius: '9999px',
    fontSize: '0.74rem',
    fontWeight: '700',
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    color: T.success,
    border: `1px solid ${T.success}`,
  },
  pulseDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: T.warning,
    boxShadow: `0 0 6px ${T.warning}`,
    display: 'inline-block',
  },
  pendingActionAlert: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '1rem',
    padding: '0.9rem 1.2rem',
    borderRadius: '0.75rem',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    border: `1px solid ${T.warning}`,
    color: T.text,
    marginBottom: '1.5rem',
    flexWrap: 'wrap',
  },
  pendingAlertContent: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    fontSize: '0.9rem',
    flex: '1 1 300px',
  },
  pendingAlertIcon: {
    fontSize: '1.3rem',
  },
  pendingAlertBtn: {
    padding: '0.5rem 1.1rem',
    backgroundColor: T.warning,
    color: '#000000',
    border: 'none',
    borderRadius: '50px',
    fontWeight: 'bold',
    fontSize: '0.85rem',
    cursor: 'pointer',
    transition: 'opacity 0.2s',
  },
  banner: (tone) => bannerStyle(tone),
  notice: { ...S.card, color: T.text, lineHeight: '1.7' },
  tabBar: S.tabBar,
  tabButton: S.tab,
  tabButtonActive: S.tabActive,
  tabPendingBadge: (isActive) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    padding: '0.15rem 0.5rem',
    borderRadius: '9999px',
    fontSize: '0.72rem',
    fontWeight: '800',
    backgroundColor: isActive ? T.warning : 'rgba(245, 158, 11, 0.2)',
    color: isActive ? '#000000' : T.warning,
    border: `1px solid ${T.warning}`,
    marginLeft: '0.45rem',
  }),
  tabPulseDot: {
    width: '6px',
    height: '6px',
    borderRadius: '50%',
    backgroundColor: 'currentColor',
    display: 'inline-block',
  },
  formWrapper: S.card,
  sectionHeaderRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '0.8rem',
    marginBottom: '1rem',
  },
  sectionTitle: S.sectionTitle,
  pendingHeaderBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    padding: '0.3rem 0.75rem',
    borderRadius: '9999px',
    fontSize: '0.75rem',
    fontWeight: '700',
    backgroundColor: 'rgba(245, 158, 11, 0.15)',
    color: T.warning,
    border: `1px solid ${T.warning}`,
  },
  formRow: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: '1rem',
    marginBottom: '1rem',
  },
  formGroup: { display: 'flex', flexDirection: 'column', marginBottom: '1rem' },
  label: S.label,
  input: { ...S.input, padding: '0.5rem', borderRadius: '0.4rem', fontSize: '0.85rem' },
  inputError: {
    ...S.input,
    padding: '0.5rem',
    borderRadius: '0.4rem',
    fontSize: '0.85rem',
    border: `2px solid ${T.error}`,
    boxShadow: '0 0 0 3px rgba(239, 68, 68, 0.25)',
  },
  inlineWarningAlert: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.65rem',
    padding: '0.75rem 1rem',
    borderRadius: '0.5rem',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    border: `1px solid ${T.error}`,
    color: T.text,
    fontSize: '0.85rem',
    margin: '0.75rem 0',
  },
  select: { ...S.select, padding: '0.5rem', borderRadius: '0.4rem', fontSize: '0.85rem' },
  helperText: S.helper,
  muted: { color: T.textMuted, fontSize: '0.75rem' },
  warning: { color: T.warning, fontSize: '0.85rem', margin: '0.5rem 0' },
  warningInline: { color: T.warning, fontSize: '0.8rem' },
  debtHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '1rem',
    flexWrap: 'wrap',
    marginTop: '1.5rem',
  },
  debtTitle: { color: T.accent, fontSize: '1.05rem', marginBottom: '0.2rem' },
  tableWrapper: S.tableWrap,
  table: S.table,
  tableHeaderRow: S.tableHeadRow,
  tableHeader: S.tableHead,
  tableRow: { backgroundColor: T.bgCard },
  tableCell: S.tableCell,
  summaryGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
    gap: '1rem',
    margin: '1.2rem 0',
  },
  summaryTile: {
    backgroundColor: T.bgTertiary,
    borderRadius: '0.6rem',
    padding: '0.9rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.3rem',
    border: `1px solid ${T.borderSoft}`,
  },
  summaryLabel: {
    color: T.textSoft,
    fontSize: '0.72rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  summaryValue: { color: T.text, fontSize: '1.25rem', fontWeight: 'bold' },
  moneyRow: { display: 'flex', gap: '1rem', flexWrap: 'wrap', margin: '1rem 0' },
  moneyBox: { display: 'flex', flexDirection: 'column', gap: '0.3rem', minWidth: '130px' },
  moneyValue: { color: T.text, fontSize: '1.1rem', fontWeight: 'bold' },
  reviewCard: {
    backgroundColor: T.bgTertiary,
    borderRadius: '0.8rem',
    padding: '1.2rem',
    marginBottom: '1rem',
    border: `1px solid ${T.borderSoft}`,
  },
  reviewHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: '1rem',
    flexWrap: 'wrap',
  },
  reviewTitle: { color: T.text, fontSize: '1.05rem' },
  badge: statusPill('info'),
  badgeWarning: statusPill('warning'),
  badgePendingAlert: {
    ...statusPill('warning'),
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
  },
  buttonGroup: {
    display: 'flex',
    gap: '0.8rem',
    alignItems: 'center',
    flexWrap: 'wrap',
    marginTop: '1rem',
  },
  submitButton: S.primaryButton,
  verifyButton: S.successButton,
  denyButton: {
    padding: '0.7rem 1.4rem',
    backgroundColor: 'transparent',
    color: T.error,
    border: `2px solid ${T.error}`,
    borderRadius: '50px',
    fontWeight: 'bold',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    transition: 'all 0.15s ease',
  },
  denyConfirmButton: {
    padding: '0.7rem 1.4rem',
    backgroundColor: T.error,
    color: T.textOnAccent,
    border: 'none',
    borderRadius: '50px',
    fontWeight: 'bold',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
  },
  denyNoticeCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.75rem',
    padding: '0.85rem 1rem',
    borderRadius: '0.6rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.borderSoft}`,
  },
  denialReasonNote: {
    fontSize: '0.74rem',
    color: T.text,
    marginTop: '0.35rem',
    lineHeight: 1.35,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
    padding: '0.25rem 0.5rem',
    borderRadius: '4px',
    border: '1px solid rgba(239, 68, 68, 0.25)',
  },
  secondaryButton: S.secondaryButton,
  linkButton: {
    backgroundColor: 'transparent',
    color: T.accent,
    border: `1px solid ${T.border}`,
    borderRadius: '4px',
    padding: '0.3rem 0.6rem',
    fontSize: '0.75rem',
    cursor: 'pointer',
  },
  disabled: S.disabled,

  // Double-Check Modal Styles
  modalBackdrop: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    backdropFilter: 'blur(5px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 9999,
    padding: '1rem',
  },
  modalCard: {
    backgroundColor: T.bgCard,
    borderRadius: '1rem',
    border: `1px solid ${T.borderSoft}`,
    boxShadow: '0 20px 45px rgba(0, 0, 0, 0.5)',
    width: '100%',
    maxWidth: '560px',
    maxHeight: '90vh',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    padding: '1.25rem 1.5rem',
    borderBottom: `1px solid ${T.borderSoft}`,
  },
  modalTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
  },
  modalTitle: {
    margin: 0,
    fontSize: '1.2rem',
    fontWeight: 'bold',
    color: T.text,
  },
  modalSubtitle: {
    margin: '0.35rem 0 0 0',
    fontSize: '0.82rem',
    color: T.textSoft,
  },
  modalCloseBtn: {
    background: 'transparent',
    border: 'none',
    color: T.textSoft,
    fontSize: '1.2rem',
    cursor: 'pointer',
    padding: '0.3rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '4px',
  },
  modalBody: {
    padding: '1.5rem',
    overflowY: 'auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '1.1rem',
  },
  modalSectionBanner: {
    padding: '0.8rem 1rem',
    borderRadius: '0.6rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.borderSoft}`,
  },
  modalSectionTitle: {
    fontSize: '1rem',
    fontWeight: 'bold',
    color: T.text,
    margin: 0,
  },
  modalSectionMeta: {
    fontSize: '0.8rem',
    color: T.textSoft,
    marginTop: '0.25rem',
  },
  modalCompareGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: '0.8rem',
  },
  modalCompareBox: {
    padding: '0.85rem',
    borderRadius: '0.6rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.borderSoft}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem',
  },
  modalCompareLabel: {
    fontSize: '0.72rem',
    fontWeight: '700',
    color: T.textSoft,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  modalCompareValue: {
    fontSize: '1.2rem',
    fontWeight: 'bold',
    color: T.text,
  },
  modalCompareSub: {
    fontSize: '0.75rem',
    color: T.textMuted,
  },
  modalIndicatorBox: (tone) => ({
    padding: '0.9rem 1rem',
    borderRadius: '0.6rem',
    backgroundColor: tone === 'success' ? 'rgba(16, 185, 129, 0.1)' : 'rgba(245, 158, 11, 0.1)',
    border: `1px solid ${tone === 'success' ? T.success : T.warning}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.35rem',
  }),
  modalIndicatorTitle: (tone) => ({
    fontSize: '0.92rem',
    fontWeight: 'bold',
    color: tone === 'success' ? T.success : T.warning,
    display: 'flex',
    alignItems: 'center',
    gap: '0.45rem',
  }),
  modalIndicatorDesc: {
    margin: 0,
    fontSize: '0.82rem',
    color: T.text,
    lineHeight: 1.45,
  },
  modalNoteBox: {
    padding: '0.75rem 0.9rem',
    borderRadius: '0.5rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.borderSoft}`,
  },
  modalDoubleCheckContainer: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.75rem',
    padding: '0.9rem 1rem',
    borderRadius: '0.6rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.accent}`,
    cursor: 'pointer',
  },
  modalDoubleCheckCheckbox: {
    marginTop: '0.2rem',
    width: '18px',
    height: '18px',
    accentColor: T.accent,
    cursor: 'pointer',
  },
  modalDoubleCheckText: {
    fontSize: '0.85rem',
    color: T.text,
    lineHeight: 1.45,
  },
  modalFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: '0.8rem',
    padding: '1.1rem 1.5rem',
    borderTop: `1px solid ${T.borderSoft}`,
    backgroundColor: T.bgCard,
  },
  headerSubmitterPill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    padding: '0.35rem 0.85rem',
    borderRadius: '9999px',
    fontSize: '0.74rem',
    fontWeight: '700',
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    color: T.accent,
    border: `1px solid ${T.accent}`,
  },
  statusPillBadge: (color) => ({
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    padding: '0.25rem 0.65rem',
    borderRadius: '9999px',
    fontSize: '0.75rem',
    fontWeight: '700',
    backgroundColor: `${color}20`,
    color: color,
    border: `1px solid ${color}`,
  }),
  submissionCard: {
    backgroundColor: T.bgTertiary,
    borderRadius: '0.85rem',
    padding: '1.25rem',
    marginBottom: '1rem',
    border: `1px solid ${T.borderSoft}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '0.8rem',
  },
  pendingHintCard: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    borderRadius: '0.5rem',
    backgroundColor: 'rgba(245, 158, 11, 0.1)',
    border: `1px solid ${T.warning}`,
    fontSize: '0.85rem',
    color: T.text,
  },
  deniedNoticeBox: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    borderRadius: '0.5rem',
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    border: `1px solid ${T.error}`,
    fontSize: '0.85rem',
    color: T.text,
  },
  confirmedNoticeBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.75rem 1rem',
    borderRadius: '0.5rem',
    backgroundColor: 'rgba(34, 197, 94, 0.1)',
    border: `1px solid ${T.success}`,
    fontSize: '0.85rem',
    color: T.text,
  },
  antiSpamWarning: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.85rem',
    padding: '1rem 1.25rem',
    borderRadius: '0.75rem',
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
    border: `1.5px solid ${T.warning}`,
    color: T.text,
    margin: '1rem 0',
  },
  cooldownBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.4rem',
    padding: '0.4rem 0.85rem',
    borderRadius: '9999px',
    fontSize: '0.82rem',
    fontWeight: '700',
    backgroundColor: 'rgba(239, 68, 68, 0.15)',
    color: T.error,
    border: `1px solid ${T.error}`,
  },
  mayorIndicator: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.65rem',
    padding: '0.65rem 0.95rem',
    borderRadius: '0.5rem',
    backgroundColor: T.bgTertiary,
    border: `1px solid ${T.borderSoft}`,
    fontSize: '0.85rem',
    margin: '0.5rem 0 1rem 0',
    color: T.text,
  },
  mayorIntegratedCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '0.85rem',
    padding: '0.9rem 1.1rem',
    borderRadius: '0.65rem',
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    border: `1.5px solid ${T.success}`,
    margin: '0.5rem 0 1.2rem 0',
  },
  rosterLinkBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.35rem',
    fontSize: '0.78rem',
    fontWeight: '700',
    color: T.accent,
    textDecoration: 'none',
    padding: '0.3rem 0.65rem',
    borderRadius: '4px',
    backgroundColor: 'rgba(59, 130, 246, 0.12)',
    border: `1px solid ${T.accent}`,
    transition: 'opacity 0.2s',
  },
  stepGuidanceBox: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.75rem',
    padding: '0.85rem 1.1rem',
    borderRadius: '0.6rem',
    backgroundColor: 'rgba(59, 130, 246, 0.08)',
    border: `1px dashed ${T.accent}`,
    color: T.text,
    fontSize: '0.85rem',
    margin: '1rem 0',
  },
  inputRequiredHighlight: {
    borderColor: T.warning,
    boxShadow: `0 0 0 2px rgba(245, 158, 11, 0.2)`,
  },
};

export default DeathAid;
