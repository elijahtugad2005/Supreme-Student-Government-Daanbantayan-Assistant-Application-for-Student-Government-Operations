import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { S, T, statusPill } from '../utils/themeStyles';
import { compressImage } from './orgUtils';
import {
  AID_TYPES,
  AID_TYPE_LABELS,
  BENEFICIARY_STATUS,
  RELEASE_METHODS,
  RELEASE_METHOD_LABELS,
  canDeleteBeneficiaryCase,
  computeBeneficiaryCollectionSummary,
  computeFundReleaseDashboardMetrics,
  createBeneficiaryCase,
  deleteBeneficiaryCase,
  listBeneficiaryCases,
  listCollections,
  releaseBeneficiaryAid,
  setBeneficiaryStatus,
} from '../services/deathAidService';

const EMPTY_FORM = {
  aidType: AID_TYPES.TECHNOCARE,
  studentName: '',
  studentProgramSection: '',
  affectedSubjectType: 'student',
  affectedPersonName: '',
  relationshipToStudent: '',
  caseSummary: '',
  memoReference: '',
  memoPhotoDataUrl: '',
  defaultContribution: '1',
};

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

const s = {
  card: { ...S.card, marginBottom: '1rem' },
  row: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' },
  group: { display: 'flex', flexDirection: 'column', marginBottom: '0.75rem' },
  label: S.label,
  input: { ...S.input, padding: '0.5rem', borderRadius: '0.4rem', fontSize: '0.85rem' },
  select: { ...S.select, padding: '0.5rem', borderRadius: '0.4rem', fontSize: '0.85rem' },
  btn: S.primaryButton,
  btn2: S.secondaryButton,
  btnDanger: {
    ...S.secondaryButton,
    borderColor: T.error,
    color: T.error,
  },
  muted: { color: T.textMuted, fontSize: '0.78rem' },
  caseCard: {
    display: 'flex',
    gap: '1rem',
    padding: '0.9rem',
    borderRadius: '0.7rem',
    border: `1px solid ${T.borderSoft}`,
    backgroundColor: T.bgTertiary,
    marginBottom: '0.75rem',
    flexWrap: 'wrap',
  },
  thumb: {
    width: '84px',
    height: '110px',
    objectFit: 'cover',
    borderRadius: '0.4rem',
    border: `1px solid ${T.border}`,
    cursor: 'zoom-in',
    backgroundColor: T.bgCard,
  },
  backdrop: {
    position: 'fixed',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    width: '100vw',
    height: '100dvh',
    backgroundColor: 'rgba(0,0,0,0.82)',
    zIndex: 10000,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '1rem',
    boxSizing: 'border-box',
  },
  modalBox: {
    backgroundColor: T.bgCard,
    border: `1px solid ${T.border}`,
    borderRadius: '0.85rem',
    maxWidth: '580px',
    width: '100%',
    maxHeight: '90dvh',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    boxShadow: '0 24px 60px rgba(0,0,0,0.45)',
  },
  modalHeader: {
    padding: '1rem 1.25rem',
    borderBottom: `1px solid ${T.borderSoft}`,
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '0.75rem',
  },
  modalBody: {
    padding: '1rem 1.25rem',
    overflowY: 'auto',
    flex: '1 1 auto',
  },
  modalFooter: {
    padding: '0.85rem 1.25rem',
    borderTop: `1px solid ${T.borderSoft}`,
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '0.6rem',
  },
  metricsStrip: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '0.5rem',
    marginTop: '0.45rem',
    fontSize: '0.78rem',
  },
  releaseBanner: {
    marginTop: '0.55rem',
    padding: '0.6rem 0.75rem',
    borderRadius: '0.5rem',
    border: `1px solid ${T.success}`,
    backgroundColor: T.bgCard,
    display: 'flex',
    gap: '0.75rem',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  warnBanner: {
    padding: '0.65rem 0.8rem',
    borderRadius: '0.5rem',
    border: `1px solid ${T.warning}`,
    backgroundColor: T.bgTertiary,
    color: T.text,
    fontSize: '0.82rem',
    marginBottom: '0.85rem',
    lineHeight: 1.45,
  },
};

/** Full-size photo viewer (lightbox) for official memo OR aid release handover evidence. */
export function MemoLightbox({ beneficiary, mode = 'memo', onClose }) {
  if (!beneficiary) return null;
  const isRelease = mode === 'release' && beneficiary.releasePhotoDataUrl;
  const photoSrc = isRelease ? beneficiary.releasePhotoDataUrl : beneficiary.memoPhotoDataUrl;
  const caption = isRelease
    ? `Release Photo Evidence — ${beneficiary.studentName} · Released ${peso(beneficiary.releasedAmount)} to ${beneficiary.recipientName}`
    : beneficiary.memoReference || 'Official SSG Memorandum';

  return createPortal(
    <div
      style={s.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isRelease ? 'Death Aid release photo evidence' : 'Official memorandum photo'}
    >
      <div style={{ maxWidth: '720px', width: '100%', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
        <img
          src={photoSrc}
          alt={caption}
          style={{ maxWidth: '100%', maxHeight: '78dvh', borderRadius: '0.5rem' }}
        />
        <div style={{ color: '#fff', marginTop: '0.6rem', fontSize: '0.85rem' }}>{caption}</div>
        <button type="button" onClick={onClose} style={{ ...s.btn2, marginTop: '0.7rem' }}>
          Close
        </button>
      </div>
    </div>,
    document.body
  );
}

function CaseSummary({ item, summary = null, onView, children }) {
  const isReleased = item.status === BENEFICIARY_STATUS.RELEASED;

  return (
    <div style={s.caseCard}>
      <img
        src={item.memoPhotoDataUrl}
        alt="Memo thumbnail"
        style={s.thumb}
        onClick={() => onView(item, 'memo')}
      />
      <div style={{ flex: 1, minWidth: '220px' }}>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={statusPill(item.aidType === AID_TYPES.TECHNOCARE ? 'info' : 'warning')}>
            {AID_TYPE_LABELS[item.aidType] || item.aidType}
          </span>
          {item.status === BENEFICIARY_STATUS.OPEN && <span style={statusPill('info')}>Open</span>}
          {item.status === BENEFICIARY_STATUS.CLOSED && <span style={statusPill('error')}>Closed</span>}
          {isReleased && <span style={statusPill('success')}>Aid Released</span>}
        </div>
        <div style={{ color: T.text, fontWeight: 700, marginTop: '0.35rem' }}>{item.studentName}</div>
        {item.studentProgramSection && <div style={s.muted}>{item.studentProgramSection}</div>}
        <div style={{ color: T.text, fontSize: '0.85rem', marginTop: '0.25rem' }}>
          Affected {item.affectedSubjectType === 'relative' ? 'relative' : 'student'}:{' '}
          <strong>{item.affectedPersonName}</strong>
          {item.relationshipToStudent ? ` (${item.relationshipToStudent})` : ''}
        </div>
        {item.caseSummary && (
          <div style={{ ...s.muted, marginTop: '0.3rem', lineHeight: 1.4 }}>{item.caseSummary}</div>
        )}
        {item.memoReference && <div style={{ ...s.muted, marginTop: '0.3rem' }}>{item.memoReference}</div>}

        {summary && (
          <div style={s.metricsStrip}>
            <span style={statusPill('success')}>
              Confirmed: {peso(summary.confirmedAmount)} ({summary.confirmedCount} section
              {summary.confirmedCount === 1 ? '' : 's'})
            </span>
            {summary.pendingCount > 0 && (
              <span style={statusPill('warning')}>
                Pending: {peso(summary.pendingAmount)} ({summary.pendingCount})
              </span>
            )}
            {summary.placeholderSectionCount > 0 && (
              <span style={statusPill('info')}>
                {summary.placeholderSectionCount} Placeholder section
                {summary.placeholderSectionCount === 1 ? '' : 's'}
              </span>
            )}
          </div>
        )}

        {isReleased && (
          <div style={s.releaseBanner}>
            {item.releasePhotoDataUrl && (
              <img
                src={item.releasePhotoDataUrl}
                alt={`Release evidence for ${item.studentName}`}
                style={{ ...s.thumb, width: '64px', height: '64px' }}
                onClick={() => onView(item, 'release')}
              />
            )}
            <div style={{ flex: 1, minWidth: '180px', fontSize: '0.8rem', color: T.text }}>
              <div>
                <strong>Released {peso(item.releasedAmount)}</strong> to{' '}
                <strong>{item.recipientName}</strong>
                {item.recipientRelationship ? ` (${item.recipientRelationship})` : ''}
              </div>
              <div style={s.muted}>
                {RELEASE_METHOD_LABELS[item.releaseMethod] || RELEASE_METHOD_LABELS.cash}
                {item.releaseReferenceNo ? ` · Ref: ${item.releaseReferenceNo}` : ''}
                {item.recipientContactOrId ? ` · ID/Contact: ${item.recipientContactOrId}` : ''}
              </div>
              <div style={s.muted}>
                Released by {item.releasedByName || 'Officer'} ·{' '}
                {item.releaseDate || formatDate(item.releasedAt)}
              </div>
              {item.releaseNotes && (
                <div style={{ ...s.muted, marginTop: '0.15rem' }}>Note: {item.releaseNotes}</div>
              )}
            </div>
          </div>
        )}

        <div style={{ marginTop: '0.55rem', display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button type="button" style={s.btn2} onClick={() => onView(item, 'memo')}>
            View official memo photo
          </button>
          {isReleased && item.releasePhotoDataUrl && (
            <button type="button" style={s.btn2} onClick={() => onView(item, 'release')}>
              View release photo evidence
            </button>
          )}
          {children}
        </div>
      </div>
    </div>
  );
}

/** Step 0 of the collection form: choose 1 or (for officers) multiple open beneficiary cases to fund. */
export function BeneficiaryPicker({
  value = null,
  onChange,
  multiple = false,
  selectedList = [],
  onChangeMultiple,
  say,
}) {
  const [cases, setCases] = useState([]);
  const [loading, setLoading] = useState(true);
  const [viewing, setViewing] = useState(null);

  useEffect(() => {
    let alive = true;
    listBeneficiaryCases({ onlyOpen: true })
      .then((rows) => alive && setCases(rows))
      .catch((e) => say?.('error', `Could not load beneficiary cases: ${e.message}`))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [say]);

  if (loading) return <p style={S.helper}>Loading active cases…</p>;
  if (cases.length === 0) {
    return (
      <p style={S.helper}>
        No active Death Aid / TechnoCare case has been published by the SSG yet.
      </p>
    );
  }

  const isSelected = (item) =>
    multiple
      ? selectedList.some((b) => b.beneficiaryId === item.beneficiaryId)
      : value?.beneficiaryId === item.beneficiaryId;

  const handleSelectClick = (item) => {
    if (multiple && typeof onChangeMultiple === 'function') {
      const exists = selectedList.some((b) => b.beneficiaryId === item.beneficiaryId);
      const next = exists
        ? selectedList.filter((b) => b.beneficiaryId !== item.beneficiaryId)
        : [...selectedList, item];
      onChangeMultiple(next);
    } else {
      onChange?.(item);
    }
  };

  return (
    <div style={{ marginBottom: '1.25rem' }}>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '0.5rem',
          flexWrap: 'wrap',
          marginBottom: '0.5rem',
        }}
      >
        <label style={{ ...s.label, marginBottom: 0 }}>
          {multiple
            ? 'Choose Death Aid / TechnoCare beneficiary case(s)'
            : 'Choose the Death Aid / TechnoCare beneficiary'}{' '}
          <span style={{ color: T.error }}>*</span>
        </label>
        {multiple && typeof onChangeMultiple === 'function' && (
          <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {selectedList.length > 0 && (
              <span style={statusPill('success')}>
                {selectedList.length} selected{selectedList.length > 1 ? ' (auto-split)' : ''}
              </span>
            )}
            {cases.length > 1 && (
              <button
                type="button"
                style={s.btn2}
                onClick={() => onChangeMultiple(cases)}
              >
                Select All Open ({cases.length})
              </button>
            )}
            {selectedList.length > 0 && (
              <button
                type="button"
                style={s.btn2}
                onClick={() => onChangeMultiple([])}
              >
                Clear
              </button>
            )}
          </div>
        )}
      </div>
      {cases.map((item) => {
        const selected = isSelected(item);
        return (
          <CaseSummary
            key={item.beneficiaryId}
            item={item}
            onView={(target, mode) => setViewing({ item: target, mode })}
          >
            <button
              type="button"
              style={selected ? s.btn : s.btn2}
              onClick={() => handleSelectClick(item)}
            >
              {selected ? '✓ Selected' : multiple ? '+ Include beneficiary' : 'Select this beneficiary'}
            </button>
          </CaseSummary>
        );
      })}
      <MemoLightbox
        beneficiary={viewing?.item}
        mode={viewing?.mode}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildInitialReleaseForm(item, summary) {
  return {
    recipientName: item?.studentName || item?.affectedPersonName || '',
    recipientRelationship:
      item?.affectedSubjectType === 'relative'
        ? item?.relationshipToStudent || 'Relative / Beneficiary Representative'
        : 'Beneficiary Student',
    recipientContactOrId: '',
    releaseMethod: RELEASE_METHODS.CASH,
    releaseReferenceNo: '',
    releaseDate: new Date().toISOString().slice(0, 10),
    releasedAmount: String(summary?.confirmedAmount ?? 0),
    releasePhotoDataUrl: '',
    releaseNotes: '',
  };
}

/** Shared modal for releasing TechnoCares / Death Aid funds to a specific recipient person. */
export function ReleaseAidModal({
  target,
  summary,
  form,
  setForm,
  releasing,
  onPhotoChange,
  onConfirm,
  onClose,
}) {
  if (!target) return null;
  const sections = Array.isArray(summary?.contributingSections) ? summary.contributingSections : [];
  const canConfirm =
    !releasing &&
    Boolean(form.releasePhotoDataUrl) &&
    Boolean(String(form.recipientName || '').trim()) &&
    Number(form.releasedAmount) >= 0;

  return createPortal(
    <div
      style={s.backdrop}
      onClick={() => !releasing && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="release-aid-modal-title"
    >
      <div style={{ ...s.modalBox, maxWidth: '640px' }} onClick={(e) => e.stopPropagation()}>
        <div style={s.modalHeader}>
          <div>
            <h4 id="release-aid-modal-title" style={{ margin: 0, color: T.text }}>
              Release {AID_TYPE_LABELS[target.aidType] || 'TechnoCare'} Fund to Beneficiary
            </h4>
            <div style={s.muted}>
              {target.beneficiaryId} · Student: <strong>{target.studentName}</strong> · Affected:{' '}
              {target.affectedPersonName}
            </div>
          </div>
          <button type="button" style={s.btn2} disabled={releasing} onClick={onClose}>
            Close
          </button>
        </div>

        <div style={s.modalBody}>
          {summary?.pendingCount > 0 && (
            <div style={s.warnBanner}>
              <strong>Heads up:</strong> {summary.pendingCount} section filing
              {summary.pendingCount === 1 ? ' is' : 's are'} still awaiting verification (
              {peso(summary.pendingAmount)}). You may still release the confirmed amount now;
              releasing will mark this case as distributed and close it to new filings.
            </div>
          )}

          {sections.length > 0 && (
            <div
              style={{
                padding: '0.65rem 0.8rem',
                borderRadius: '0.5rem',
                border: `1px solid ${T.borderSoft}`,
                backgroundColor: T.bgTertiary,
                marginBottom: '0.85rem',
              }}
            >
              <div
                style={{
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  color: T.text,
                  marginBottom: '0.4rem',
                  display: 'flex',
                  justifyContent: 'space-between',
                }}
              >
                <span>Confirmed Contributing Sections ({sections.length})</span>
                <span style={{ color: T.success }}>Total: {peso(summary?.confirmedAmount || 0)}</span>
              </div>
              <div style={{ maxHeight: '110px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.22rem' }}>
                {sections.map((sec) => (
                  <div
                    key={sec.collectionId || sec.section}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontSize: '0.76rem',
                      color: T.textMuted,
                    }}
                  >
                    <span>
                      {sec.section}
                      {sec.collectionId ? ` (${sec.collectionId})` : ''}
                    </span>
                    <strong style={{ color: T.text }}>{peso(sec.amount)}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div style={s.row}>
            <div style={s.group}>
              <label style={s.label}>
                Received by (Specific Person Full Name) <span style={{ color: T.error }}>*</span>
              </label>
              <input
                type="text"
                style={s.input}
                value={form.recipientName}
                onChange={(e) => setForm((p) => ({ ...p, recipientName: e.target.value }))}
                placeholder="Full name of student or authorized representative"
              />
            </div>

            <div style={s.group}>
              <label style={s.label}>Relationship to Beneficiary</label>
              <input
                type="text"
                style={s.input}
                value={form.recipientRelationship}
                onChange={(e) =>
                  setForm((p) => ({ ...p, recipientRelationship: e.target.value }))
                }
                placeholder="e.g. Beneficiary Student, Mother, Guardian"
              />
            </div>
          </div>

          <div style={s.row}>
            <div style={s.group}>
              <label style={s.label}>
                Amount Distributed (₱) <span style={{ color: T.error }}>*</span>
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                style={s.input}
                value={form.releasedAmount}
                onChange={(e) => setForm((p) => ({ ...p, releasedAmount: e.target.value }))}
              />
              <span style={s.muted}>
                Confirmed collected across {summary?.confirmedCount || 0} section(s):{' '}
                {peso(summary?.confirmedAmount || 0)}
              </span>
            </div>

            <div style={s.group}>
              <label style={s.label}>Distribution Method</label>
              <select
                style={s.select}
                value={form.releaseMethod || RELEASE_METHODS.CASH}
                onChange={(e) => setForm((p) => ({ ...p, releaseMethod: e.target.value }))}
              >
                {Object.entries(RELEASE_METHOD_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={s.row}>
            <div style={s.group}>
              <label style={s.label}>Recipient Student ID / Contact No.</label>
              <input
                type="text"
                style={s.input}
                value={form.recipientContactOrId || ''}
                onChange={(e) =>
                  setForm((p) => ({ ...p, recipientContactOrId: e.target.value }))
                }
                placeholder="e.g. 2024-10842 or 0917xxxxxxx"
              />
            </div>

            <div style={s.group}>
              <label style={s.label}>Voucher / Transfer Reference #</label>
              <input
                type="text"
                style={s.input}
                value={form.releaseReferenceNo || ''}
                onChange={(e) => setForm((p) => ({ ...p, releaseReferenceNo: e.target.value }))}
                placeholder="e.g. TC-REL-001 or GCash Ref #"
              />
            </div>
          </div>

          <div style={s.row}>
            <div style={s.group}>
              <label style={s.label}>Date Distributed</label>
              <input
                type="date"
                style={s.input}
                value={form.releaseDate || ''}
                onChange={(e) => setForm((p) => ({ ...p, releaseDate: e.target.value }))}
              />
            </div>

            <div style={s.group}>
              <label style={s.label}>Handover Notes (optional)</label>
              <input
                type="text"
                style={s.input}
                value={form.releaseNotes}
                onChange={(e) => setForm((p) => ({ ...p, releaseNotes: e.target.value }))}
                placeholder="e.g. Handed over at SSG Office with signed receipt"
              />
            </div>
          </div>

          <div style={s.group}>
            <label style={s.label}>
              Handover Photo Evidence <span style={{ color: T.error }}>* (Required)</span>
            </label>
            <input type="file" accept="image/*" onChange={onPhotoChange} />
            {!form.releasePhotoDataUrl ? (
              <span style={{ ...s.muted, color: T.warning, marginTop: '0.35rem' }}>
                Attach a photo proving the fund was handed over to the recipient before confirming
                release.
              </span>
            ) : (
              <div
                style={{
                  marginTop: '0.6rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '0.75rem',
                }}
              >
                <img
                  src={form.releasePhotoDataUrl}
                  alt="Handover photo preview"
                  style={{ ...s.thumb, width: '96px', height: '96px', cursor: 'default' }}
                />
                <span style={{ fontSize: '0.8rem', color: T.success, fontWeight: 600 }}>
                  Photo evidence attached and ready for audit record.
                </span>
              </div>
            )}
          </div>
        </div>

        <div style={s.modalFooter}>
          <button type="button" style={s.btn2} disabled={releasing} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            style={canConfirm ? s.btn : { ...s.btn, ...S.disabled }}
            disabled={!canConfirm}
            onClick={onConfirm}
          >
            {releasing ? 'Releasing…' : 'Confirm Release to Beneficiary'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Printable official distribution voucher / handover receipt for released TechnoCares cases. */
export function ReleaseReceiptModal({ item, summary, onClose }) {
  if (!item) return null;
  const sections = Array.isArray(summary?.contributingSections) ? summary.contributingSections : [];
  const methodLabel = RELEASE_METHOD_LABELS[item.releaseMethod] || RELEASE_METHOD_LABELS.cash;

  const handlePrint = () => {
    const win = window.open('', '_blank', 'width=760,height=920');
    if (!win) return;
    const sectionRowsHtml =
      sections.length > 0
        ? sections
            .map(
              (sec) =>
                `<tr><td>${escapeHtml(sec.section)}</td><td>${escapeHtml(
                  sec.collectionId || '—'
                )}</td><td style="text-align:right">${escapeHtml(peso(sec.amount))}</td></tr>`
            )
            .join('')
        : '<tr><td colspan="3" style="text-align:center;color:#666">No itemized confirmed sections linked</td></tr>';

    win.document.write(`<!doctype html>
<html>
<head>
  <title>TechnoCares Distribution Voucher - ${escapeHtml(item.beneficiaryId)}</title>
  <style>
    body { font-family: Arial, sans-serif; padding: 28px; color: #111; max-width: 700px; margin: 0 auto; }
    h1 { font-size: 18px; margin: 0 0 4px; text-transform: uppercase; letter-spacing: 0.04em; }
    .sub { color: #555; font-size: 12px; margin-bottom: 18px; }
    .box { border: 1px solid #ccc; border-radius: 6px; padding: 14px; margin-bottom: 16px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; font-size: 13px; }
    .lbl { color: #666; font-size: 11px; text-transform: uppercase; }
    .val { font-weight: 700; margin-top: 2px; }
    .amount { font-size: 22px; color: #0f766e; font-weight: 800; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; margin-top: 8px; }
    th, td { border: 1px solid #ddd; padding: 6px 8px; text-align: left; }
    th { background: #f3f4f6; }
    .photo { max-width: 260px; max-height: 220px; border: 1px solid #ccc; border-radius: 6px; margin-top: 8px; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 28px; margin-top: 36px; font-size: 12px; }
    .sig-line { border-top: 1px solid #111; padding-top: 6px; text-align: center; }
  </style>
</head>
<body>
  <h1>SSG TechnoCares — Official Aid Distribution Voucher</h1>
  <div class="sub">Case ID: ${escapeHtml(item.beneficiaryId)} · Type: ${escapeHtml(
      AID_TYPE_LABELS[item.aidType] || item.aidType
    )} · Status: RELEASED</div>

  <div class="box">
    <div class="lbl">Total Fund Distributed</div>
    <div class="amount">${escapeHtml(peso(item.releasedAmount))}</div>
  </div>

  <div class="box">
    <div class="grid">
      <div><div class="lbl">Beneficiary Student</div><div class="val">${escapeHtml(item.studentName)}</div></div>
      <div><div class="lbl">Affected Person</div><div class="val">${escapeHtml(item.affectedPersonName)}</div></div>
      <div><div class="lbl">Received By (Specific Person)</div><div class="val">${escapeHtml(item.recipientName)}</div></div>
      <div><div class="lbl">Relationship</div><div class="val">${escapeHtml(item.recipientRelationship || 'Beneficiary')}</div></div>
      <div><div class="lbl">Recipient ID / Contact</div><div class="val">${escapeHtml(item.recipientContactOrId || '—')}</div></div>
      <div><div class="lbl">Distribution Method</div><div class="val">${escapeHtml(methodLabel)}</div></div>
      <div><div class="lbl">Reference / Voucher #</div><div class="val">${escapeHtml(item.releaseReferenceNo || '—')}</div></div>
      <div><div class="lbl">Date Distributed</div><div class="val">${escapeHtml(
        item.releaseDate || formatDate(item.releasedAt)
      )}</div></div>
    </div>
    ${
      item.releaseNotes
        ? `<div style="margin-top:10px;font-size:12px"><strong>Notes:</strong> ${escapeHtml(
            item.releaseNotes
          )}</div>`
        : ''
    }
  </div>

  <div class="box">
    <div class="lbl">Contributing Sections Breakdown (${sections.length})</div>
    <table>
      <thead><tr><th>Section</th><th>Collection ID</th><th style="text-align:right">Confirmed Amount</th></tr></thead>
      <tbody>${sectionRowsHtml}</tbody>
    </table>
  </div>

  ${
    item.releasePhotoDataUrl
      ? `<div class="box"><div class="lbl">Handover Photo Evidence</div><img class="photo" src="${escapeHtml(
          item.releasePhotoDataUrl
        )}" alt="Handover Evidence"/></div>`
      : ''
  }

  <div class="sigs">
    <div><div class="sig-line"><strong>${escapeHtml(
      item.recipientName
    )}</strong><br/>Recipient Signature Over Printed Name</div></div>
    <div><div class="sig-line"><strong>${escapeHtml(
      item.releasedByName || 'SSG Officer'
    )}</strong><br/>Releasing Officer (${escapeHtml(item.releasedByRole || 'Officer')})</div></div>
  </div>
  <script>window.onload = function(){ window.print(); };</script>
</body>
</html>`);
    win.document.close();
  };

  return createPortal(
    <div
      style={s.backdrop}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="TechnoCares Fund Distribution Receipt"
    >
      <div style={{ ...s.modalBox, maxWidth: '640px' }} onClick={(e) => e.stopPropagation()}>
        <div style={s.modalHeader}>
          <div>
            <h4 style={{ margin: 0, color: T.text }}>Official TechnoCares Distribution Receipt</h4>
            <div style={s.muted}>
              {item.beneficiaryId} · {AID_TYPE_LABELS[item.aidType] || item.aidType}
            </div>
          </div>
          <button type="button" style={s.btn2} onClick={onClose}>
            Close
          </button>
        </div>

        <div style={s.modalBody}>
          <div
            style={{
              padding: '0.9rem',
              borderRadius: '0.6rem',
              border: `1px solid ${T.success}`,
              backgroundColor: T.bgTertiary,
              marginBottom: '0.9rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.5rem',
            }}
          >
            <div>
              <div style={s.muted}>Amount Distributed</div>
              <div style={{ fontSize: '1.4rem', fontWeight: 800, color: T.success }}>
                {peso(item.releasedAmount)}
              </div>
            </div>
            <span style={statusPill('success')}>Distributed to Recipient</span>
          </div>

          <div style={s.row}>
            <div style={s.group}>
              <span style={s.muted}>Received By (Specific Person)</span>
              <strong style={{ color: T.text }}>{item.recipientName}</strong>
              {item.recipientRelationship && (
                <span style={s.muted}>{item.recipientRelationship}</span>
              )}
            </div>
            <div style={s.group}>
              <span style={s.muted}>Beneficiary Student &amp; Affected Person</span>
              <strong style={{ color: T.text }}>{item.studentName}</strong>
              <span style={s.muted}>Affected: {item.affectedPersonName}</span>
            </div>
            <div style={s.group}>
              <span style={s.muted}>Distribution Method &amp; Reference</span>
              <strong style={{ color: T.text }}>{methodLabel}</strong>
              <span style={s.muted}>
                {item.releaseReferenceNo ? `Ref: ${item.releaseReferenceNo}` : 'No reference #'}
                {item.recipientContactOrId ? ` · ID/Contact: ${item.recipientContactOrId}` : ''}
              </span>
            </div>
            <div style={s.group}>
              <span style={s.muted}>Released By &amp; Date</span>
              <strong style={{ color: T.text }}>{item.releasedByName || 'SSG Officer'}</strong>
              <span style={s.muted}>
                {item.releaseDate || formatDate(item.releasedAt)}
              </span>
            </div>
          </div>

          {item.releaseNotes && (
            <div style={{ ...s.muted, marginBottom: '0.75rem' }}>
              <strong style={{ color: T.text }}>Handover Notes:</strong> {item.releaseNotes}
            </div>
          )}

          {sections.length > 0 && (
            <div
              style={{
                padding: '0.65rem 0.8rem',
                borderRadius: '0.5rem',
                border: `1px solid ${T.borderSoft}`,
                backgroundColor: T.bgTertiary,
                marginBottom: '0.85rem',
              }}
            >
              <div style={{ fontSize: '0.78rem', fontWeight: 700, color: T.text, marginBottom: '0.4rem' }}>
                Contributing Sections ({sections.length})
              </div>
              <div style={{ maxHeight: '130px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                {sections.map((sec) => (
                  <div
                    key={sec.collectionId || sec.section}
                    style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.78rem', color: T.textMuted }}
                  >
                    <span>
                      {sec.section} {sec.collectionId ? `(${sec.collectionId})` : ''}
                    </span>
                    <strong style={{ color: T.text }}>{peso(sec.amount)}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}

          {item.releasePhotoDataUrl && (
            <div style={{ textAlign: 'center', marginTop: '0.5rem' }}>
              <div style={{ ...s.muted, marginBottom: '0.35rem' }}>Handover Photo Evidence</div>
              <img
                src={item.releasePhotoDataUrl}
                alt={`Handover evidence for ${item.recipientName}`}
                style={{
                  maxWidth: '100%',
                  maxHeight: '240px',
                  borderRadius: '0.5rem',
                  border: `1px solid ${T.border}`,
                }}
              />
            </div>
          )}
        </div>

        <div style={s.modalFooter}>
          <button type="button" style={s.btn2} onClick={onClose}>
            Close
          </button>
          <button type="button" style={s.btn} onClick={handlePrint}>
            Print Distribution Receipt
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Confirmation modal for safely deleting a mis-input or duplicate beneficiary case. */
export function DeleteBeneficiaryModal({
  target,
  reason,
  setReason,
  deleting,
  onConfirm,
  onClose,
}) {
  if (!target) return null;
  return createPortal(
    <div
      style={s.backdrop}
      onClick={() => !deleting && onClose()}
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-beneficiary-modal-title"
    >
      <div style={{ ...s.modalBox, maxWidth: '480px' }} onClick={(e) => e.stopPropagation()}>
        <div style={s.modalHeader}>
          <div>
            <h4 id="delete-beneficiary-modal-title" style={{ margin: 0, color: T.error }}>
              Delete Beneficiary Case
            </h4>
            <div style={s.muted}>
              {target.beneficiaryId} · {target.studentName}
            </div>
          </div>
          <button type="button" style={s.btn2} disabled={deleting} onClick={onClose}>
            Close
          </button>
        </div>

        <div style={s.modalBody}>
          <p style={{ margin: '0 0 0.85rem', color: T.text, fontSize: '0.86rem', lineHeight: 1.5 }}>
            Remove <strong>{target.studentName}</strong> (Affected:{' '}
            <strong>{target.affectedPersonName}</strong>) from TechnoCares / Death Aid? This action
            is logged in the Audit Trail and cannot be undone.
          </p>
          <div style={s.group}>
            <label style={s.label}>Reason for deletion (optional)</label>
            <input
              type="text"
              style={s.input}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Mis-input typo in student name or duplicate entry"
              disabled={deleting}
            />
          </div>
        </div>

        <div style={s.modalFooter}>
          <button type="button" style={s.btn2} disabled={deleting} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            style={deleting ? { ...s.btnDanger, ...S.disabled } : s.btnDanger}
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? 'Deleting…' : 'Confirm Delete'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Dedicated Officer tab: TechnoCares Fund Release & Distribution to Specific Beneficiaries. */
export function FundReleaseView({ actor, say }) {
  const [cases, setCases] = useState([]);
  const [collections, setCollections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState('all'); // 'all' | 'ready' | 'released'
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedCaseId, setExpandedCaseId] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [receiptTarget, setReceiptTarget] = useState(null);

  const [releaseTarget, setReleaseTarget] = useState(null);
  const [releaseForm, setReleaseForm] = useState(() => buildInitialReleaseForm(null, null));
  const [releasing, setReleasing] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [caseRows, colRows] = await Promise.all([
        listBeneficiaryCases(),
        listCollections().catch(() => []),
      ]);
      setCases(caseRows);
      setCollections(colRows);
    } catch (e) {
      say('error', `Could not load TechnoCares fund release data: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [say]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!releaseTarget && !viewing && !receiptTarget) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (!releasing) setReleaseTarget(null);
        setViewing(null);
        setReceiptTarget(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [releaseTarget, viewing, receiptTarget, releasing]);

  const metrics = useMemo(
    () => computeFundReleaseDashboardMetrics(cases, collections),
    [cases, collections]
  );

  const filterBySearch = useCallback(
    (list) => {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return list;
      return list.filter(
        (item) =>
          String(item.beneficiaryId || '').toLowerCase().includes(q) ||
          String(item.studentName || '').toLowerCase().includes(q) ||
          String(item.affectedPersonName || '').toLowerCase().includes(q) ||
          String(item.recipientName || '').toLowerCase().includes(q) ||
          String(item.studentProgramSection || '').toLowerCase().includes(q) ||
          String(item.releaseReferenceNo || '').toLowerCase().includes(q)
      );
    },
    [searchQuery]
  );

  const visibleReady = useMemo(
    () => (filterMode === 'released' ? [] : filterBySearch(metrics.readyCases)),
    [filterMode, metrics.readyCases, filterBySearch]
  );
  const visibleReleased = useMemo(
    () => (filterMode === 'ready' ? [] : filterBySearch(metrics.releasedCases)),
    [filterMode, metrics.releasedCases, filterBySearch]
  );

  const openReleaseModal = (enrichedItem) => {
    setReleaseTarget(enrichedItem);
    setReleaseForm(buildInitialReleaseForm(enrichedItem, enrichedItem.summary));
  };

  const onReleasePhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      return say('error', 'Please choose a photo image file as handover evidence.');
    }
    try {
      const dataUrl = await compressImage(file, { maxSize: 1200, quality: 0.8 });
      setReleaseForm((prev) => ({ ...prev, releasePhotoDataUrl: dataUrl }));
    } catch {
      say('error', 'Could not process that photo. Try another image file.');
    }
  };

  const handleConfirmRelease = async () => {
    if (!releaseTarget || releasing) return;
    setReleasing(true);
    try {
      const res = await releaseBeneficiaryAid({
        beneficiary: releaseTarget,
        recipientName: releaseForm.recipientName,
        recipientRelationship: releaseForm.recipientRelationship,
        recipientContactOrId: releaseForm.recipientContactOrId,
        releaseMethod: releaseForm.releaseMethod,
        releaseReferenceNo: releaseForm.releaseReferenceNo,
        releaseDate: releaseForm.releaseDate,
        releasedAmount: Number(releaseForm.releasedAmount),
        releasePhotoDataUrl: releaseForm.releasePhotoDataUrl,
        releaseNotes: releaseForm.releaseNotes,
        confirmedCount: releaseTarget.summary?.confirmedCount || 0,
        officer: actor,
      });
      say(
        'success',
        `Distributed ${peso(res.releasedAmount)} to ${res.recipientName} (${
          RELEASE_METHOD_LABELS[res.releaseMethod] || 'Cash Handover'
        }) with handover photo evidence recorded in the audit trail.`
      );
      setReleaseTarget(null);
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      setReleasing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteBeneficiaryCase({
        beneficiary: deleteTarget,
        reason: deleteReason,
        officer: actor,
      });
      say('success', `Beneficiary case ${deleteTarget.beneficiaryId} (${deleteTarget.studentName}) deleted.`);
      setDeleteTarget(null);
      setDeleteReason('');
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div>
      {/* KPI Summary Strip */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '0.85rem',
          marginBottom: '1rem',
        }}
      >
        <div style={{ ...s.card, marginBottom: 0 }}>
          <div style={s.muted}>Confirmed Funds Ready to Release</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: T.accent, marginTop: '0.2rem' }}>
            {peso(metrics.totalReadyAmount)}
          </div>
          <div style={s.muted}>
            {metrics.readyCount} active case{metrics.readyCount === 1 ? '' : 's'} ({metrics.readyWithFundsCount} with confirmed funds)
          </div>
        </div>
        <div style={{ ...s.card, marginBottom: 0 }}>
          <div style={s.muted}>Total Funds Distributed</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: T.success, marginTop: '0.2rem' }}>
            {peso(metrics.totalDistributedAmount)}
          </div>
          <div style={s.muted}>
            {metrics.releasedCount} beneficiary case{metrics.releasedCount === 1 ? '' : 's'} released
          </div>
        </div>
        <div style={{ ...s.card, marginBottom: 0 }}>
          <div style={s.muted}>Awaiting Verification</div>
          <div style={{ fontSize: '1.35rem', fontWeight: 800, color: T.warning, marginTop: '0.2rem' }}>
            {peso(metrics.totalPendingAmount)}
          </div>
          <div style={s.muted}>Pending section remittances not yet confirmed</div>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div style={{ ...s.card, display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          {[
            { id: 'all', label: `All Cases (${cases.length})` },
            { id: 'ready', label: `Ready to Release (${metrics.readyCount})` },
            { id: 'released', label: `Distributed (${metrics.releasedCount})` },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              style={filterMode === opt.id ? s.btn : s.btn2}
              onClick={() => setFilterMode(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <input
          type="text"
          style={{ ...s.input, minWidth: '240px', flex: '1 1 240px', maxWidth: '380px' }}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search student, recipient, case ID, or ref #…"
          aria-label="Search TechnoCares fund releases"
        />
      </div>

      {loading ? (
        <div style={s.card}>
          <p style={S.helper}>Loading TechnoCares fund release records…</p>
        </div>
      ) : (
        <>
          {/* Ready to Release Section */}
          {filterMode !== 'released' && (
            <div style={s.card}>
              <h3 style={S.sectionTitle}>Ready to Release to Specific Beneficiary</h3>
              <p style={{ ...s.muted, marginTop: '-0.35rem', marginBottom: '0.85rem' }}>
                Verify each beneficiary&apos;s confirmed collections, then release the funds directly
                to the student or authorized representative with mandatory handover photo evidence.
              </p>
              {visibleReady.length === 0 ? (
                <p style={S.helper}>No unreleased beneficiary cases match your current filter.</p>
              ) : (
                visibleReady.map((item) => {
                  const isExpanded = expandedCaseId === item.beneficiaryId;
                  const sections = item.summary?.contributingSections || [];
                  return (
                    <CaseSummary
                      key={item.beneficiaryId}
                      item={item}
                      summary={item.summary}
                      onView={(target, mode) => setViewing({ item: target, mode })}
                    >
                      <button
                        type="button"
                        style={s.btn}
                        onClick={() => openReleaseModal(item)}
                      >
                        Release Fund to Person ({peso(item.summary?.confirmedAmount || 0)})
                      </button>
                      {(() => {
                        const delCheck = canDeleteBeneficiaryCase(item, collections);
                        return (
                          <button
                            type="button"
                            style={delCheck.allowed ? s.btnDanger : { ...s.btnDanger, ...S.disabled }}
                            disabled={!delCheck.allowed}
                            title={
                              delCheck.allowed
                                ? 'Delete mis-input or duplicate beneficiary case'
                                : delCheck.reason
                            }
                            onClick={() => {
                              setDeleteTarget(item);
                              setDeleteReason('');
                            }}
                          >
                            Delete
                          </button>
                        );
                      })()}
                      {sections.length > 0 && (
                        <button
                          type="button"
                          style={s.btn2}
                          onClick={() =>
                            setExpandedCaseId(isExpanded ? null : item.beneficiaryId)
                          }
                        >
                          {isExpanded
                            ? 'Hide Section Breakdown'
                            : `Contributing Sections (${sections.length})`}
                        </button>
                      )}
                      {isExpanded && sections.length > 0 && (
                        <div
                          style={{
                            width: '100%',
                            marginTop: '0.5rem',
                            padding: '0.6rem 0.75rem',
                            borderRadius: '0.5rem',
                            border: `1px solid ${T.borderSoft}`,
                            backgroundColor: T.bgCard,
                          }}
                        >
                          <div style={{ fontSize: '0.76rem', fontWeight: 700, color: T.text, marginBottom: '0.35rem' }}>
                            Confirmed Section Contributions
                          </div>
                          {sections.map((sec) => (
                            <div
                              key={sec.collectionId || sec.section}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: '0.76rem',
                                color: T.textMuted,
                                padding: '0.15rem 0',
                              }}
                            >
                              <span>
                                {sec.section} {sec.collectionId ? `· ${sec.collectionId}` : ''}
                              </span>
                              <strong style={{ color: T.text }}>{peso(sec.amount)}</strong>
                            </div>
                          ))}
                        </div>
                      )}
                    </CaseSummary>
                  );
                })
              )}
            </div>
          )}

          {/* Distributed / Released History Section */}
          {filterMode !== 'ready' && (
            <div style={s.card}>
              <h3 style={S.sectionTitle}>Distributed Funds History</h3>
              {visibleReleased.length === 0 ? (
                <p style={S.helper}>No funds have been released to beneficiaries yet.</p>
              ) : (
                visibleReleased.map((item) => (
                  <CaseSummary
                    key={item.beneficiaryId}
                    item={item}
                    summary={item.summary}
                    onView={(target, mode) => setViewing({ item: target, mode })}
                  >
                    <button
                      type="button"
                      style={s.btn}
                      onClick={() => setReceiptTarget(item)}
                    >
                      View / Print Distribution Receipt
                    </button>
                  </CaseSummary>
                ))
              )}
            </div>
          )}
        </>
      )}

      <ReleaseAidModal
        target={releaseTarget}
        summary={releaseTarget?.summary}
        form={releaseForm}
        setForm={setReleaseForm}
        releasing={releasing}
        onPhotoChange={onReleasePhoto}
        onConfirm={handleConfirmRelease}
        onClose={() => setReleaseTarget(null)}
      />

      <ReleaseReceiptModal
        item={receiptTarget}
        summary={receiptTarget?.summary}
        onClose={() => setReceiptTarget(null)}
      />

      <DeleteBeneficiaryModal
        target={deleteTarget}
        reason={deleteReason}
        setReason={setDeleteReason}
        deleting={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <MemoLightbox
        beneficiary={viewing?.item}
        mode={viewing?.mode}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}

/** Officer tab: publish, close, and release beneficiary cases with mandatory photo evidence. */
export function BeneficiariesView({ actor, say }) {
  const [cases, setCases] = useState([]);
  const [collections, setCollections] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [receiptTarget, setReceiptTarget] = useState(null);

  // Release Aid Modal state
  const [releaseTarget, setReleaseTarget] = useState(null);
  const [releaseForm, setReleaseForm] = useState(() => buildInitialReleaseForm(null, null));
  const [releasing, setReleasing] = useState(false);

  // Delete Mis-input Beneficiary Modal state
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [caseRows, colRows] = await Promise.all([
        listBeneficiaryCases(),
        listCollections().catch(() => []),
      ]);
      setCases(caseRows);
      setCollections(colRows);
    } catch (e) {
      say('error', `Could not load beneficiary cases: ${e.message}`);
    } finally {
      setLoading(false);
    }
  }, [say]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!releaseTarget && !viewing) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setReleaseTarget(null);
        setViewing(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [releaseTarget, viewing]);

  const summariesByCase = useMemo(() => {
    const map = {};
    for (const item of cases) {
      map[item.beneficiaryId] = computeBeneficiaryCollectionSummary(
        collections,
        item.beneficiaryId
      );
    }
    return map;
  }, [cases, collections]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return say('error', 'Please choose an image file.');
    try {
      set({ memoPhotoDataUrl: await compressImage(file, { maxSize: 1200, quality: 0.8 }) });
    } catch {
      say('error', 'Could not process that image. Try another file.');
    }
  };

  const onReleasePhoto = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      return say('error', 'Please choose a photo image file as handover evidence.');
    }
    try {
      const dataUrl = await compressImage(file, { maxSize: 1200, quality: 0.8 });
      setReleaseForm((prev) => ({ ...prev, releasePhotoDataUrl: dataUrl }));
    } catch {
      say('error', 'Could not process that photo. Try another image file.');
    }
  };

  const submit = async () => {
    setSaving(true);
    try {
      const id = await createBeneficiaryCase(form, actor);
      say('success', `${id} published. Students can now select this beneficiary.`);
      setForm(EMPTY_FORM);
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (item) => {
    try {
      const next = item.status === BENEFICIARY_STATUS.OPEN ? BENEFICIARY_STATUS.CLOSED : BENEFICIARY_STATUS.OPEN;
      await setBeneficiaryStatus(item, next, actor);
      await load();
    } catch (e) {
      say('error', e.message);
    }
  };

  const openReleaseModal = (item) => {
    const summary = summariesByCase[item.beneficiaryId] || { confirmedAmount: 0, confirmedCount: 0, contributingSections: [] };
    setReleaseTarget(item);
    setReleaseForm(buildInitialReleaseForm(item, summary));
  };

  const handleConfirmRelease = async () => {
    if (!releaseTarget || releasing) return;
    const summary = summariesByCase[releaseTarget.beneficiaryId] || { confirmedCount: 0 };
    setReleasing(true);
    try {
      const res = await releaseBeneficiaryAid({
        beneficiary: releaseTarget,
        recipientName: releaseForm.recipientName,
        recipientRelationship: releaseForm.recipientRelationship,
        recipientContactOrId: releaseForm.recipientContactOrId,
        releaseMethod: releaseForm.releaseMethod,
        releaseReferenceNo: releaseForm.releaseReferenceNo,
        releaseDate: releaseForm.releaseDate,
        releasedAmount: Number(releaseForm.releasedAmount),
        releasePhotoDataUrl: releaseForm.releasePhotoDataUrl,
        releaseNotes: releaseForm.releaseNotes,
        confirmedCount: summary.confirmedCount,
        officer: actor,
      });
      say(
        'success',
        `Aid released (${peso(res.releasedAmount)}) to ${res.recipientName} with photo evidence recorded in the audit trail.`
      );
      setReleaseTarget(null);
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      setReleasing(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteBeneficiaryCase({
        beneficiary: deleteTarget,
        reason: deleteReason,
        officer: actor,
      });
      say('success', `Beneficiary case ${deleteTarget.beneficiaryId} (${deleteTarget.studentName}) deleted.`);
      setDeleteTarget(null);
      setDeleteReason('');
      await load();
    } catch (e) {
      say('error', e.message);
    } finally {
      setDeleting(false);
    }
  };

  const releaseSummary = releaseTarget
    ? summariesByCase[releaseTarget.beneficiaryId] || {
      confirmedAmount: 0,
      confirmedCount: 0,
      pendingCount: 0,
      pendingAmount: 0,
    }
    : null;

  return (
    <div>
      <div style={s.card}>
        <h3 style={S.sectionTitle}>Publish a Death Aid / TechnoCare beneficiary</h3>
        <div style={s.row}>
          <div style={s.group}>
            <label style={s.label}>Aid type *</label>
            <select style={s.select} value={form.aidType} onChange={(e) => set({ aidType: e.target.value })}>
              <option value={AID_TYPES.TECHNOCARE}>TechnoCare (hospitalization)</option>
              <option value={AID_TYPES.DEATH_AID}>Death Aid (bereavement)</option>
            </select>
          </div>
          <div style={s.group}>
            <label style={s.label}>Name of the student *</label>
            <input style={s.input} value={form.studentName} onChange={(e) => set({ studentName: e.target.value })} />
          </div>
          <div style={s.group}>
            <label style={s.label}>Program &amp; section</label>
            <input
              style={s.input}
              value={form.studentProgramSection}
              onChange={(e) => set({ studentProgramSection: e.target.value })}
              placeholder="e.g. BSED-MATHEMATICS 1A"
            />
          </div>
          <div style={s.group}>
            <label style={s.label}>Who is affected? *</label>
            <select
              style={s.select}
              value={form.affectedSubjectType}
              onChange={(e) =>
                set({
                  affectedSubjectType: e.target.value,
                  affectedPersonName: e.target.value === 'student' ? form.studentName : form.affectedPersonName,
                })
              }
            >
              <option value="student">The student</option>
              <option value="relative">A relative / guardian</option>
            </select>
          </div>
          <div style={s.group}>
            <label style={s.label}>Name of affected relative or student *</label>
            <input
              style={s.input}
              value={form.affectedPersonName}
              onChange={(e) => set({ affectedPersonName: e.target.value })}
            />
          </div>
          <div style={s.group}>
            <label style={s.label}>Relationship to student</label>
            <input
              style={s.input}
              value={form.relationshipToStudent}
              onChange={(e) => set({ relationshipToStudent: e.target.value })}
              placeholder="e.g. Self, Mother, Father"
            />
          </div>
          <div style={s.group}>
            <label style={s.label}>Memorandum reference</label>
            <input
              style={s.input}
              value={form.memoReference}
              onChange={(e) => set({ memoReference: e.target.value })}
              placeholder="Memorandum No. 003, Series of 2026-2027"
            />
          </div>
          <div style={s.group}>
            <label style={s.label}>Suggested contribution per student (₱)</label>
            <input
              style={s.input}
              type="number"
              min="0"
              value={form.defaultContribution}
              onChange={(e) => set({ defaultContribution: e.target.value })}
            />
          </div>
        </div>
        <div style={s.group}>
          <label style={s.label}>Call for donation / case summary</label>
          <textarea
            style={{ ...s.input, minHeight: '70px' }}
            value={form.caseSummary}
            onChange={(e) => set({ caseSummary: e.target.value })}
          />
        </div>
        <div style={s.group}>
          <label style={s.label}>Photo of the memo *</label>
          <input type="file" accept="image/*" onChange={onPhoto} />
          {form.memoPhotoDataUrl && (
            <img src={form.memoPhotoDataUrl} alt="Memo preview" style={{ ...s.thumb, marginTop: '0.5rem' }} />
          )}
        </div>
        <button type="button" style={saving ? { ...s.btn, ...S.disabled } : s.btn} disabled={saving} onClick={submit}>
          {saving ? 'Publishing…' : 'Publish beneficiary case'}
        </button>
      </div>

      <div style={s.card}>
        <h3 style={S.sectionTitle}>Published cases &amp; aid release</h3>
        {loading ? (
          <p style={S.helper}>Loading…</p>
        ) : cases.length === 0 ? (
          <p style={S.helper}>No beneficiary cases yet.</p>
        ) : (
          cases.map((item) => {
            const isReleased = item.status === BENEFICIARY_STATUS.RELEASED;
            return (
              <CaseSummary
                key={item.beneficiaryId}
                item={item}
                summary={summariesByCase[item.beneficiaryId]}
                onView={(target, mode) => setViewing({ item: target, mode })}
              >
                {!isReleased ? (
                  <>
                    <button
                      type="button"
                      style={s.btn}
                      onClick={() => openReleaseModal(item)}
                    >
                      Release Aid to Beneficiary
                    </button>
                    <button type="button" style={s.btn2} onClick={() => toggle(item)}>
                      {item.status === BENEFICIARY_STATUS.OPEN ? 'Close case' : 'Reopen case'}
                    </button>
                    {(() => {
                      const delCheck = canDeleteBeneficiaryCase(item, collections);
                      return (
                        <button
                          type="button"
                          style={delCheck.allowed ? s.btnDanger : { ...s.btnDanger, ...S.disabled }}
                          disabled={!delCheck.allowed}
                          title={
                            delCheck.allowed
                              ? 'Delete mis-input or duplicate beneficiary case'
                              : delCheck.reason
                          }
                          onClick={() => {
                            setDeleteTarget(item);
                            setDeleteReason('');
                          }}
                        >
                          Delete
                        </button>
                      );
                    })()}
                  </>
                ) : (
                  <button
                    type="button"
                    style={s.btn}
                    onClick={() =>
                      setReceiptTarget({
                        ...item,
                        summary: summariesByCase[item.beneficiaryId],
                      })
                    }
                  >
                    View / Print Distribution Receipt
                  </button>
                )}
              </CaseSummary>
            );
          })
        )}
      </div>

      <ReleaseAidModal
        target={releaseTarget}
        summary={releaseSummary}
        form={releaseForm}
        setForm={setReleaseForm}
        releasing={releasing}
        onPhotoChange={onReleasePhoto}
        onConfirm={handleConfirmRelease}
        onClose={() => setReleaseTarget(null)}
      />

      <ReleaseReceiptModal
        item={receiptTarget}
        summary={receiptTarget?.summary}
        onClose={() => setReceiptTarget(null)}
      />

      <DeleteBeneficiaryModal
        target={deleteTarget}
        reason={deleteReason}
        setReason={setDeleteReason}
        deleting={deleting}
        onConfirm={handleConfirmDelete}
        onClose={() => setDeleteTarget(null)}
      />

      <MemoLightbox
        beneficiary={viewing?.item}
        mode={viewing?.mode}
        onClose={() => setViewing(null)}
      />
    </div>
  );
}
