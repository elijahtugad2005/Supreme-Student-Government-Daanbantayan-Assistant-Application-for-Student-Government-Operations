// components/Document/DocumentDashboard.jsx
// PURPOSE: Phase 1 — document repository. Upload, list, preview, download and
// label administrative documents.
//
// No AI here by design. The specification is explicit that the repository comes
// first, and building it on the plain record means Gemini processing in Phase 2
// enriches documents that already exist rather than becoming a prerequisite for
// having any.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../AuthContext/AuthContext.jsx';
import { useTheme } from '../../contexts/ThemeContext';
import {
  ACCEPT_ATTRIBUTE,
  DOC_STATUS,
  DOC_STATUS_LABELS,
  canPreviewInline,
  formatBytes,
  formatDate,
  MAX_FILE_BYTES,
} from '../../utils/documentLabels';
import {
  deleteDocument,
  ensureSeedLabels,
  getDocumentUrl,
  searchDocuments,
  subscribeToDocuments,
  subscribeToLabels,
  updateDocument,
  uploadDocument,
  validateFile,
} from '../../services/documentService';
import auditService from '../../services/auditService';
import { S, T, statusPill, statusBanner } from '../../utils/themeStyles';
import { fileStore, isMongoMode, storageWarning } from '../../services/fileStore';
import {
  driveStore,
  DEFAULT_DOCUMENTS_DRIVE_FOLDER_URL,
} from '../../services/fileStore/driveStore';
import AiStatusBadge from './AiStatusBadge.jsx';
import DocumentAnalysis from './DocumentAnalysis.jsx';
import DocumentDetailModal from './DocumentDetailModal.jsx';
import DocumentPreviewModal from './DocumentPreviewModal.jsx';
import stylesModule from './DocumentDashboard.module.css';
import {
  HiDocumentText,
  HiUpload,
  HiEye,
  HiDownload,
  HiTrash,
  HiX,
  HiTag,
  HiFolderOpen,
  HiSearch,
  HiPencil,
  HiSparkles,
  HiExternalLink,
  HiCheck,
  HiCheckCircle,
  HiExclamationCircle,
  HiCloudUpload,
} from 'react-icons/hi';

const STATUS_TONE = {
  [DOC_STATUS.APPROVED]: 'success',
  [DOC_STATUS.UNDER_REVIEW]: 'warning',
  [DOC_STATUS.PENDING]: 'info',
};

const emptyForm = () => ({
  title: '',
  documentNumber: '',
  status: DOC_STATUS.PENDING,
  documentDate: new Date().toISOString().slice(0, 10),
  labels: [],
});

function DocumentDashboard() {
  const { currentUser, userName } = useAuth();
  const { theme } = useTheme();
  const isClassic = theme === 'dark';
  const actor = { uid: currentUser?.uid, name: userName || currentUser?.displayName || 'Unknown' };

  const [documents, setDocuments] = useState([]);
  const [labels, setLabels] = useState([]);
  const [banner, setBanner] = useState(null);
  const [booting, setBooting] = useState(true);

  // ── Filters ──
  const [term, setTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState([]);

  // ── Upload ──
  const [form, setForm] = useState(emptyForm);
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [progress, setProgress] = useState(null);
  const [busy, setBusy] = useState(false);
  const [uploadStepState, setUploadStepState] = useState(''); // 'reading' | 'uploading' | 'analyzing'
  const [autoAnalyseId, setAutoAnalyseId] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);

  // ── Feedback progress animations for file actions ──
  const [downloadingDocId, setDownloadingDocId] = useState(null);
  const [deletingDocId, setDeletingDocId] = useState(null);
  const [openingDriveDocId, setOpeningDriveDocId] = useState(null);
  const [driveStatusById, setDriveStatusById] = useState({});
  const [documentsDriveFolder, setDocumentsDriveFolder] = useState(() =>
    driveStore.getConfiguredFolder('documents')
  );
  const activeDocumentsDriveUrl =
    documentsDriveFolder?.url || DEFAULT_DOCUMENTS_DRIVE_FOLDER_URL;
  const hasAnyDriveSyncFailure = Object.values(driveStatusById).some(
    (entry) => entry?.state === 'failed'
  );
  const bannerTimerRef = useRef(null);

  // ── Detail / preview ──
  const [openId, setOpenId] = useState('');
  const [previewUrl, setPreviewUrl] = useState(null);
  const [previewError, setPreviewError] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [previewProgress, setPreviewProgress] = useState(0);
  const previewCache = useRef(new Map());
  const previewAbortRef = useRef(null);
  const [modalDocId, setModalDocId] = useState(null);
  const [modalSaving, setModalSaving] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const dismissBanner = useCallback(() => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setBanner(null);
  }, []);

  const say = useCallback((type, message, options = {}) => {
    if (bannerTimerRef.current) {
      clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setBanner({
      type,
      message,
      title: options.title || null,
      actionLabel: options.actionLabel || null,
      actionHref: options.actionHref || null,
    });
    const shouldAutoDismiss =
      options.persist !== true && (type === 'success' || type === 'info');
    if (shouldAutoDismiss) {
      const duration = options.actionHref ? 10000 : 5500;
      bannerTimerRef.current = setTimeout(() => {
        setBanner(null);
        bannerTimerRef.current = null;
      }, duration);
    }
  }, []);

  useEffect(() => () => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
  }, []);

  // ── Load ──
  useEffect(() => {
    let alive = true;

    const unsubDocs = subscribeToDocuments(
      (rows) => {
        if (!alive) return;
        setDocuments(rows);
      },
      (error) => alive && say('error', `Could not load documents: ${error.message}`)
    );

    // The taxonomy is seeded on first run so the label UI is never empty.
    ensureSeedLabels()
      .catch((error) => alive && say('error', `Could not prepare labels: ${error.message}`))
      .finally(() => alive && setBooting(false));

    const unsubLabels = subscribeToLabels(
      (rows) => alive && setLabels(rows),
      (error) => alive && say('error', `Could not load labels: ${error.message}`)
    );

    return () => {
      alive = false;
      unsubDocs();
      unsubLabels();
      previewCache.current.clear();
      fileStore.revokeAll?.();
    };
  }, [say]);

  // Keep the configured Google Drive Documents folder permanently visible from env,
  // and upgrade to the backend-resolved Documents subfolder URL when Synced Storage responds.
  useEffect(() => {
    const fallbackFolder = driveStore.getConfiguredFolder('documents');
    if (!currentUser || !isMongoMode) {
      setDocumentsDriveFolder(fallbackFolder);
      return undefined;
    }
    let alive = true;
    driveStore
      .getFolders({ folder: 'documents' })
      .then((res) => {
        if (!alive) return;
        setDocumentsDriveFolder(
          res?.enabled && res.documentsFolder?.url ? res.documentsFolder : fallbackFolder
        );
      })
      .catch(() => {
        if (alive) setDocumentsDriveFolder(fallbackFolder);
      });
    return () => {
      alive = false;
    };
  }, [currentUser]);

  const handleOpenInDrive = useCallback(
    async (doc) => {
      if (!doc?.mongoFileId) {
        say(
          'error',
          'This document is not stored in MongoDB GridFS Synced Storage. Use Download to open it directly.',
          { title: 'Google Drive unavailable' }
        );
        return;
      }
      const docLabel = doc.title || doc.originalFileName || 'this document';
      setOpeningDriveDocId(doc.id);
      setDriveStatusById((prev) => ({ ...prev, [doc.id]: { state: 'checking' } }));
      say('syncing', `Checking whether “${docLabel}” is already in the Google Drive Documents folder…`, {
        title: 'Checking Google Drive',
        persist: true,
      });

      try {
        let link = await driveStore.getUrl(doc.mongoFileId);
        let syncedJustNow = false;

        if (!link) {
          syncedJustNow = true;
          setDriveStatusById((prev) => ({ ...prev, [doc.id]: { state: 'syncing' } }));
          say(
            'syncing',
            `Not in Google Drive yet — automatically copying “${docLabel}” to the Documents folder. No manual upload needed.`,
            { title: 'Syncing to Google Drive', persist: true }
          );
          const synced = await driveStore.resync(doc.mongoFileId);
          link = synced?.webViewLink || null;
        }

        if (link && /^https:\/\/drive\.google\.com\//i.test(link)) {
          setDriveStatusById((prev) => ({ ...prev, [doc.id]: { state: 'synced', link } }));
          const popup = window.open(link, '_blank', 'noopener,noreferrer');
          say(
            'success',
            syncedJustNow
              ? popup
                ? `“${docLabel}” was automatically synced to Google Drive (Documents) and opened in a new tab.`
                : `“${docLabel}” was synced to Google Drive (Documents). Use the button below if your browser blocked the new tab.`
              : popup
                ? `Opened “${docLabel}” from the Google Drive Documents folder.`
                : `“${docLabel}” is ready in Google Drive. Use the button below if your browser blocked the new tab.`,
            {
              title: syncedJustNow ? 'Synced to Google Drive' : 'Opened in Google Drive',
              actionLabel: 'Open in Drive',
              actionHref: link,
            }
          );
        } else {
          setDriveStatusById((prev) => ({ ...prev, [doc.id]: { state: 'failed' } }));
          say(
            'error',
            `Could not sync “${docLabel}” to Google Drive. Ask Permission to access Google Drive first, or use Download to access the file directly.`,
            {
              title: 'Ask Permission to access Google Drive',
              actionLabel: 'Ask Permission / Open Drive Folder',
              actionHref: activeDocumentsDriveUrl,
            }
          );
        }
      } catch (err) {
        setDriveStatusById((prev) => ({ ...prev, [doc.id]: { state: 'failed' } }));
        say(
          'error',
          `${err?.message || `Could not sync “${docLabel}” to Google Drive.`} Ask Permission to access Google Drive first, or use Download to access the file directly.`,
          {
            title: 'Ask Permission to access Google Drive',
            actionLabel: 'Ask Permission / Open Drive Folder',
            actionHref: activeDocumentsDriveUrl,
          }
        );
      } finally {
        setOpeningDriveDocId(null);
      }
    },
    [say, activeDocumentsDriveUrl]
  );

  // Clear autoAnalyseId when document is updated in Firestore or is no longer processing
  useEffect(() => {
    if (!autoAnalyseId) return;
    const target = documents.find((d) => d.id === autoAnalyseId);
    if (target && target.aiState && target.aiState !== 'processing') {
      setAutoAnalyseId('');
      setUploadStepState('');
    }
  }, [documents, autoAnalyseId]);

  // Fallback safety timeout so autoAnalyseId can never hang indefinitely
  useEffect(() => {
    if (!autoAnalyseId) return;
    const timer = setTimeout(() => {
      setAutoAnalyseId('');
      setUploadStepState('');
    }, 45000);
    return () => clearTimeout(timer);
  }, [autoAnalyseId]);

  const activeLabels = useMemo(() => labels.filter((l) => l.active), [labels]);

  const visible = useMemo(
    () => searchDocuments(documents, { term, status: statusFilter, labels: labelFilter }),
    [documents, term, statusFilter, labelFilter]
  );

  const counts = useMemo(() => {
    const out = { total: documents.length };
    Object.values(DOC_STATUS).forEach((s) => {
      out[s] = documents.filter((d) => d.status === s).length;
    });
    return out;
  }, [documents]);

  const labelCounts = useMemo(() => {
    const map = {};
    documents.forEach((docItem) => {
      const seen = new Set(Array.isArray(docItem.labels) ? docItem.labels : []);
      seen.forEach((lid) => {
        map[lid] = (map[lid] || 0) + 1;
      });
    });
    return map;
  }, [documents]);

  const activeModalDoc = useMemo(
    () => (modalDocId ? documents.find((d) => d.id === modalDocId) || null : null),
    [documents, modalDocId]
  );

  // ── Upload handlers ──
  const pickFile = (selected) => {
    setFileError('');
    setFile(null);
    if (!selected) return;
    const check = validateFile(selected);
    if (!check.ok) return setFileError(check.message);
    setFile(selected);
    // Pre-fill the title from the filename; the officer can correct it.
    setForm((prev) => ({
      ...prev,
      title: prev.title || selected.name.replace(/\.[^.]+$/, ''),
    }));
  };

  const toggleFormLabel = (slug) =>
    setForm((prev) => ({
      ...prev,
      labels: prev.labels.includes(slug)
        ? prev.labels.filter((l) => l !== slug)
        : [...prev.labels, slug],
    }));

  const submitUpload = async () => {
    setFileError('');
    if (!file) return setFileError('Choose a file to upload.');
    if (!form.title.trim()) return setFileError('Enter a title.');

    setBusy(true);
    setUploadStepState('reading');
    setProgress(15);

    const docTitle = form.title.trim();
    const docLabels = form.labels || [];
    const uploadedFile = file;

    let id = null;

    try {
      // Stage: reading file binary & validating buffer
      await new Promise((r) => setTimeout(r, 350));
      setUploadStepState('uploading');

      id = await uploadDocument({
        file: uploadedFile,
        metadata: {
          ...form,
        },
        actor,
        onProgress: setProgress,
      });
    } catch (error) {
      // Primary upload failed — preserve form so user can correct and retry
      say('error', error.message);
      setUploadStepState('');
      setBusy(false);
      return;
    }

    // ── Primary Mutation Succeeded ──────────────────────────────
    // Immediately transition state and clear form to prevent duplicate uploads
    setUploadStepState('analyzing');
    say('success', `“${docTitle}” uploaded. Reading and evaluating document content…`);
    setFile(null);
    setForm(emptyForm());
    setProgress(null);
    setOpenId(id);
    setAutoAnalyseId(id);
    setBusy(false);

    // ── Audit Trail (Separated Recovery) ─────────────────────────
    // An audit log failure must never invalidate or fail a successful document upload
    try {
      const performer = actor?.name || actor?.email || 'Authorized Officer';
      await auditService.logDocumentAdd(
        performer,
        docTitle,
        (docLabels && docLabels.length > 0) ? docLabels.join(', ') : 'Institutional'
      );
    } catch (auditError) {
      console.warn('Audit trail log failed for document upload (non-blocking):', auditError);
    }
  };

  // ── Preview ──
  const loadPreview = useCallback(async (doc, force = false) => {
    if (!doc) return;

    // Fast session cache hit (<500ms requirement)
    if (!force && previewCache.current.has(doc.id)) {
      const cached = previewCache.current.get(doc.id);
      setPreviewUrl(cached);
      setPreviewError('');
      setPreviewLoading(false);
      setIframeLoaded(true);
      return;
    }

    if (force) {
      previewCache.current.delete(doc.id);
      setPreviewUrl(null);
    }

    const fileName = doc.originalFileName || doc.title || '';
    const mime = doc.mimeType || '';
    if (!canPreviewInline(fileName) && !canPreviewInline(mime)) {
      setPreviewLoading(false);
      setIframeLoaded(false);
      setPreviewUrl(null);
      setPreviewError(
        `This file (${fileName.split('.').pop()?.toUpperCase() || 'document'}) cannot be viewed in browser iframe. Use the Download button to view in desktop apps.`
      );
      return;
    }

    setPreviewLoading(true);
    setIframeLoaded(false);
    setPreviewError('');
    setPreviewProgress(45);

    if (previewAbortRef.current) {
      previewAbortRef.current.aborted = true;
    }
    const currentReq = { aborted: false };
    previewAbortRef.current = currentReq;

      // Render free-tier cold-start guard: never flash a blank iframe at 6s while
      // `getDocumentUrl` is still waking the backend; advance progress smoothly and
      // enforce a generous 60s hard timeout instead.
      const coldStartHintTimer = setTimeout(() => {
        if (!currentReq.aborted) {
          setPreviewProgress((p) => (p < 75 ? 75 : p));
        }
      }, 6000);
      const hardTimeoutTimer = setTimeout(() => {
        if (!currentReq.aborted) {
          currentReq.aborted = true;
          setPreviewLoading(false);
          setPreviewError(
            'Document server took too long to respond (cold start). Please click Retry or use Download.'
          );
        }
    }, 60000);

    try {
      const url = await getDocumentUrl(doc, { disposition: 'inline', fresh: Boolean(force), freshBlobUrl: true, throwOnError: true });
      if (currentReq.aborted) return;

      clearTimeout(coldStartHintTimer);
      clearTimeout(hardTimeoutTimer);
      setPreviewProgress(100);

      if (!url) {
        throw new Error('No preview file available for this document.');
      }

      previewCache.current.set(doc.id, url);
      setPreviewUrl(url);

      // Fast auto-reveal: browser PDF plugins often don't trigger iframe.onLoad reliably,
      // so unblock the viewer immediately after a short 250ms render tick.
      setTimeout(() => {
        if (!currentReq.aborted) {
          setIframeLoaded(true);
          setPreviewLoading(false);
        }
      }, 250);
    } catch (error) {
      if (currentReq.aborted) return;
      clearTimeout(coldStartHintTimer);
      clearTimeout(hardTimeoutTimer);
      setPreviewLoading(false);
      setPreviewError(error.message || 'Failed to load preview.');
    }
  }, []);

  const openPreviewModal = (document) => {
    setPreviewDoc(document);
    loadPreview(document);
  };

  const closePreviewModal = () => {
    setPreviewDoc(null);
    setPreviewUrl(null);
    setPreviewError('');
    setPreviewLoading(false);
    setIframeLoaded(false);
  };

  const download = async (document) => {
    setDownloadingDocId(document.id);
    try {
      const url = await getDocumentUrl(document, { disposition: 'attachment', throwOnError: true });
      if (!url) throw new Error('No file is attached to this document.');
      const link = window.document.createElement('a');
      link.href = url;
      link.download = document.originalFileName || 'document';
      link.rel = 'noopener';
      link.click();
      say('success', `Downloading “${document.originalFileName || document.title}”…`);
    } catch (error) {
      say('error', `Download failed: ${error.message}`);
    } finally {
      setTimeout(() => setDownloadingDocId(null), 800);
    }
  };

  const handleSaveModalDoc = async (patch) => {
    if (!activeModalDoc) return;
    setModalSaving(true);
    try {
      const updates = {
        title: patch.title.trim(),
        labels: patch.labels || [],
      };
      if (patch.documentNumber !== undefined) {
        updates.documentNumber = patch.documentNumber.trim();
      }
      if (patch.description !== undefined) {
        updates.description = patch.description.trim();
      }
      // Preserve real AI-extracted or existing subject; never overwrite subject with description
      if (patch.subject !== undefined) {
        updates.subject = patch.subject.trim();
      }
      if (patch.status) updates.status = patch.status;
      if (patch.signatureChecklist) {
        updates.signatureChecklist = patch.signatureChecklist;
        updates.signatures = patch.signatureChecklist;
      }
      await updateDocument(activeModalDoc.id, updates, actor);
      say('success', `“${patch.title}” metadata saved.`);
      setModalDocId(null);
    } catch (error) {
      say('error', `Could not update document: ${error.message}`);
    } finally {
      setModalSaving(false);
    }
  };

  const remove = async (document) => {
    setBusy(true);
    setDeletingDocId(document.id);
    setConfirmDelete(null);
    previewCache.current.delete(document.id);
    if (openId === document.id) {
      setOpenId('');
      setPreviewUrl(null);
    }

    // Optimistic UI update: remove from list immediately
    const prevDocs = documents;
    setDocuments((current) => current.filter((d) => d.id !== document.id));

    try {
      // Pass the full document object so deleteDocument doesn't need to re-fetch getDoc()
      await deleteDocument(document);
    } catch (error) {
      // Rollback only when the primary deletion mutation fails!
      setDocuments(prevDocs);
      say('error', error.message);
      setBusy(false);
      setDeletingDocId(null);
      return;
    }

    // ── Primary Deletion Succeeded ──────────────────────────────
    say('success', `“${document.title}” deleted.`);
    setBusy(false);
    setDeletingDocId(null);

    // ── Audit Trail (Separated Recovery) ─────────────────────────
    // Audit failure must never restore the deleted document in the UI
    try {
      const performer = actor?.name || actor?.email || 'Authorized Officer';
      await auditService.logDocumentDelete(
        performer,
        document.title || document.originalFileName || 'Document'
      );
    } catch (auditError) {
      console.warn('Audit trail log failed for document deletion (non-blocking):', auditError);
    }
  };

  const hasFilters = term || statusFilter || labelFilter.length > 0;

  return (
    <div className={`${stylesModule.container} ${isClassic ? stylesModule.docClassic : ''}`} style={styles.page}>
      {/* Top Decorative Ethnic Tribal Band (Classic Maroon Gold Theme Only) */}
      {isClassic && <div className={stylesModule.tribalBorderTop} aria-hidden="true" />}

      <header className={stylesModule.headerWrap} style={styles.header}>
        <HiDocumentText className={stylesModule.headerIcon} style={styles.headerIcon} />
        <div style={{ flex: 1 }}>
          <div className={stylesModule.eyebrowBadge}>
            <span>{isClassic ? 'SSG OFFICIAL ARCHIVE & LEGISLATIVE VAULT' : 'ADMINISTRATIVE ARCHIVE'}</span>
          </div>
          <h1 className={stylesModule.headerTitle} style={styles.title}>Document Repository</h1>
          <p className={stylesModule.headerSubtitle} style={styles.subtitle}>
            Upload, organise and retrieve administrative documents. AI analysis is added in the
            next phase — everything filed now becomes AI-processable.
          </p>
        </div>
        {documentsDriveFolder?.url && (
          <a
            href={documentsDriveFolder.url}
            target="_blank"
            rel="noopener noreferrer"
            className={stylesModule.btnSecondary}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '0.45rem',
              padding: '0.55rem 0.9rem',
              borderRadius: '8px',
              textDecoration: 'none',
              fontWeight: 600,
              fontSize: '0.84rem',
              whiteSpace: 'nowrap',
              alignSelf: 'center',
            }}
            title="Open the shared Google Drive Documents folder for SSG officers"
          >
            <HiFolderOpen style={{ fontSize: '1.05rem' }} />
            <span>Documents Folder (Drive)</span>
            <HiExternalLink style={{ fontSize: '0.9rem' }} />
          </a>
        )}
      </header>

      <AiStatusBadge />

      {storageWarning && (
        <div className={stylesModule.storageNotice} style={styles.storageNotice}>
          <strong>{isMongoMode ? 'MongoDB GridFS mode.' : 'Local storage mode.'}</strong> {storageWarning}
        </div>
      )}

      {banner &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role={banner.type === 'error' ? 'alert' : 'status'}
            aria-live={banner.type === 'error' ? 'assertive' : 'polite'}
            className={`${stylesModule.floatingStatusToast} ${
              banner.type === 'error'
                ? stylesModule.floatingToastError
                : banner.type === 'syncing' || banner.type === 'info'
                  ? stylesModule.floatingToastSyncing
                  : stylesModule.floatingToastSuccess
            }`}
          >
            <div className={stylesModule.floatingToastIcon} aria-hidden="true">
              {banner.type === 'syncing' ? (
                <span className={stylesModule.spinningCircle} />
              ) : banner.type === 'error' ? (
                <HiExclamationCircle />
              ) : (
                <HiCheckCircle />
              )}
            </div>
            <div className={stylesModule.floatingToastBody}>
              {banner.title && (
                <div className={stylesModule.floatingToastTitle}>{banner.title}</div>
              )}
              <div className={stylesModule.floatingToastMessage}>{banner.message}</div>
              {banner.actionHref && banner.actionLabel && (
                <a
                  href={banner.actionHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={stylesModule.floatingToastAction}
                >
                  <span>{banner.actionLabel}</span>
                  <HiExternalLink aria-hidden="true" />
                </a>
              )}
            </div>
            <button
              type="button"
              onClick={dismissBanner}
              aria-label="Dismiss notification"
              className={stylesModule.floatingToastClose}
            >
              <HiX />
            </button>
          </div>,
          document.body
        )}

      <div className={stylesModule.statsGrid} style={styles.stats}>
        <Stat label="Documents" value={counts.total} />
        <Stat label="Pending" value={counts[DOC_STATUS.PENDING] || 0} tone="pending" />
        <Stat label="Under Review" value={counts[DOC_STATUS.UNDER_REVIEW] || 0} />
        <Stat label="Approved" value={counts[DOC_STATUS.APPROVED] || 0} tone="approved" />
      </div>

      {/* ── Upload ── */}
      <section className={stylesModule.brutalistCard} style={styles.card}>
        <h2 className={stylesModule.cardSectionTitle} style={styles.sectionTitle}>
          <HiUpload /> Upload a document
        </h2>

        <div style={styles.formGrid}>
          <Field label="Title *">
            <input
              className={stylesModule.brutalistInput}
              style={styles.input}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="e.g., Resolution No. 2026-014"
              maxLength={140}
              disabled={busy}
            />
          </Field>

          <Field label="Document number">
            <input
              className={stylesModule.brutalistInput}
              style={styles.input}
              value={form.documentNumber}
              onChange={(e) => setForm({ ...form, documentNumber: e.target.value })}
              placeholder="e.g., 2026-014"
              disabled={busy}
            />
          </Field>

          <Field label="Document date">
            <input
              type="date"
              className={stylesModule.brutalistInput}
              style={styles.input}
              value={form.documentDate}
              onChange={(e) => setForm({ ...form, documentDate: e.target.value })}
              disabled={busy}
            />
          </Field>

          <Field label="Status">
            <select
              className={stylesModule.brutalistInput}
              style={styles.input}
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              disabled={busy}
            >
              {Object.entries(DOC_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div style={styles.labelRow}>
          <span className={stylesModule.brutalistFieldLabel} style={styles.label}>
            Labels {form.labels.length > 0 ? `(${form.labels.length} selected)` : '(Click to select)'}
          </span>
          <div style={styles.chipRow}>
            {activeLabels.map((l) => {
              const isSelected = form.labels.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  title={l.description}
                  aria-pressed={isSelected}
                  onClick={() => toggleFormLabel(l.id)}
                  className={`${stylesModule.brutalistChip} ${isSelected ? stylesModule.brutalistChipActive : ''}`}
                  style={{
                    ...styles.chip,
                    ...(isSelected ? styles.chipActive : {}),
                  }}
                  disabled={busy}
                >
                  {isSelected ? <HiCheck aria-hidden="true" /> : <HiTag aria-hidden="true" />}
                  <span>{l.name}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 1: Choose or Drag & Drop file (always visible) */}
        <div className={stylesModule.uploadStepBox} style={styles.uploadStep}>
          <div style={styles.stepHeader}>
            <span className={stylesModule.stepBadge} style={styles.stepNumber}>1</span>
            <span className={stylesModule.stepHeadline} style={styles.stepTitle}>Drag & Drop or Upload Document</span>
          </div>

          <div
            className={`${stylesModule.dropZoneArea} ${isDragOver ? stylesModule.dropZoneActive : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (!busy) setIsDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOver(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsDragOver(false);
              if (busy) return;
              const droppedFiles = e.dataTransfer.files;
              if (droppedFiles && droppedFiles.length > 0) {
                pickFile(droppedFiles[0]);
              }
            }}
          >
            <input
              type="file"
              accept={ACCEPT_ATTRIBUTE}
              onChange={(e) => pickFile(e.target.files?.[0])}
              className={stylesModule.hiddenFileInput}
              disabled={busy}
              title="Click or drag file to upload"
            />
            <div className={stylesModule.dropZoneIconWrap}>
              <HiUpload />
            </div>
            <div className={stylesModule.dropZoneTitle}>
              {isDragOver ? 'Drop file here to upload' : 'Drag & drop your document here, or click to browse'}
            </div>
            <div className={stylesModule.dropZoneSubtext}>
              Accepted formats: {ACCEPT_ATTRIBUTE.replace(/,/g, ', ')} · Up to {formatBytes(MAX_FILE_BYTES)}
            </div>
            <div className={stylesModule.pdfRecommendationBadge}>
              <HiDocumentText aria-hidden="true" />
              <span>Highly recommended: Use PDF format for your document</span>
            </div>
          </div>
          {fileError && <p style={styles.errorText}>{fileError}</p>}
        </div>

        {/* Step 2: Upload (only when file selected) */}
        {file && (
          <div className={stylesModule.uploadStepBox} style={styles.uploadStep}>
            <div style={styles.stepHeader}>
              <span className={stylesModule.stepBadge} style={styles.stepNumber}>2</span>
              <span className={stylesModule.stepHeadline} style={styles.stepTitle}>Confirm and upload</span>
            </div>
            {/\.(docx?)$/i.test(file.name || '') && (
              <div className={stylesModule.wordNoticeCard} role="note">
                <div className={stylesModule.wordNoticeTitle}>
                  <HiExclamationCircle aria-hidden="true" />
                  <span>The software has limitations for viewing Word (.doc / .docx) files</span>
                </div>
                <p className={stylesModule.wordNoticeLead}>
                  Please use a PDF file for easier upload and instant in-browser viewing.
                </p>
                <p className={stylesModule.wordNoticeTech}>
                  Technical note: Web browsers cannot render Word (.docx/.doc) binaries inline without downloading or opening in Google Drive.
                </p>
                <div className={stylesModule.pdfConvertGuide}>
                  <div className={stylesModule.pdfConvertGuideTitle}>Quick guide: Convert DOCX to PDF</div>
                  <ul className={stylesModule.pdfConvertList}>
                    <li><strong>Microsoft Office (Word):</strong> File &rarr; Export &rarr; Create PDF/XPS (or File &rarr; Save As &rarr; PDF)</li>
                    <li><strong>Google Docs / Google Sheets:</strong> File &rarr; Download &rarr; PDF Document (.pdf) (or File &rarr; Export &rarr; PDF)</li>
                  </ul>
                </div>
              </div>
            )}
            <div className={stylesModule.selectedFileFrame} style={styles.selectedFile}>
              <div style={styles.fileInfo}>
                <strong>{file.name}</strong>
                <span style={styles.fileSize}>{formatBytes(file.size)}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', flexWrap: 'wrap' }}>
                <button
                  onClick={submitUpload}
                  disabled={busy}
                  className={stylesModule.btnPrimary}
                  style={styles.primary}
                >
                  {busy ? (
                    <>
                      <span className={stylesModule.spinningCircleWhite} />
                      <span>
                        {uploadStepState === 'reading'
                          ? 'Reading file buffer…'
                          : uploadStepState === 'uploading'
                            ? 'Uploading bytes…'
                            : uploadStepState === 'analyzing'
                              ? 'Evaluating content…'
                              : 'Processing…'}
                      </span>
                    </>
                  ) : (
                    <>
                      <HiUpload /> Upload document
                    </>
                  )}
                </button>
                {busy && (
                  <div className={stylesModule.progressIndicator}>
                    <span className={stylesModule.spinningCircle} />
                    <span>
                      {uploadStepState === 'reading'
                        ? 'PHASE 1: INGESTION'
                        : uploadStepState === 'uploading'
                          ? `PHASE 2: STREAMING ${progress || 0}%`
                          : 'PHASE 3: AI SCANNING'}
                    </span>
                  </div>
                )}
              </div>
              {progress !== null && !busy && <span style={styles.progressNote}>{progress}%</span>}
            </div>
          </div>
        )}
      </section>

      {/* ── Filters ── */}
      <section className={stylesModule.brutalistCard} style={styles.card}>
        <div className={stylesModule.archiveHeaderRow}>
          <h2 className={stylesModule.cardSectionTitle} style={{ ...styles.sectionTitle, marginBottom: 0 }}>
            <HiFolderOpen /> Archive ({visible.length} of {documents.length})
          </h2>
          <div className={stylesModule.archiveDriveActions}>
            <a
              href={activeDocumentsDriveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={stylesModule.archiveDriveLink}
              title="Open the shared Google Drive Documents folder directly (Google Drive handles access requests)"
            >
              <HiCloudUpload aria-hidden="true" />
              <span>Open Google Drive Documents Folder</span>
              <HiExternalLink aria-hidden="true" />
            </a>
            {hasAnyDriveSyncFailure && (
              <a
                href={activeDocumentsDriveUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={stylesModule.archiveDrivePermBadge}
                title="Drive sync did not complete — open Google Drive to request folder access"
              >
                <HiExclamationCircle aria-hidden="true" />
                <span>Ask Permission to access Google Drive</span>
              </a>
            )}
          </div>
        </div>

        <div style={styles.filterRow}>
          <div style={styles.searchWrap}>
            <HiSearch style={styles.searchIcon} />
            <input
              className={stylesModule.brutalistInput}
              style={{ ...styles.input, paddingLeft: '2.2rem' }}
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              placeholder="Search title, number, filename or office…"
            />
          </div>

          <select
            className={stylesModule.brutalistInput}
            style={{ ...styles.input, width: 'auto' }}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">All statuses</option>
            {Object.entries(DOC_STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label} ({counts[value] || 0})
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              onClick={() => {
                setTerm('');
                setStatusFilter('');
                setLabelFilter([]);
              }}
              className={stylesModule.btnSecondary}
              style={styles.secondary}
            >
              <HiX /> Clear
            </button>
          )}
        </div>

        <div className={stylesModule.labelFilterBlock}>
          <div className={stylesModule.labelFilterHeader}>
            <span className={stylesModule.labelFilterGuide}>
              Filter by label (click to toggle)
            </span>
            {labelFilter.length > 0 && (
              <button
                type="button"
                onClick={() => setLabelFilter([])}
                className={stylesModule.clearLabelsLink}
              >
                <HiX aria-hidden="true" />
                <span>Clear {labelFilter.length} selected</span>
              </button>
            )}
          </div>

          <div style={styles.chipRow} role="group" aria-label="Filter documents by label">
            <button
              type="button"
              aria-pressed={labelFilter.length === 0}
              onClick={() => setLabelFilter([])}
              className={`${stylesModule.brutalistChip} ${labelFilter.length === 0 ? stylesModule.brutalistChipActive : ''}`}
              style={{
                ...styles.chip,
                ...(labelFilter.length === 0 ? styles.chipActive : {}),
              }}
            >
              {labelFilter.length === 0 && <HiCheck aria-hidden="true" />}
              <span>All Labels</span>
              <span className={stylesModule.chipCount}>{documents.length}</span>
            </button>

            {activeLabels.map((l) => {
              const isSelected = labelFilter.includes(l.id);
              const count = labelCounts[l.id] || 0;
              return (
                <button
                  key={l.id}
                  type="button"
                  title={l.description}
                  aria-pressed={isSelected}
                  onClick={() =>
                    setLabelFilter((prev) =>
                      prev.includes(l.id) ? prev.filter((x) => x !== l.id) : [...prev, l.id]
                    )
                  }
                  className={`${stylesModule.brutalistChip} ${isSelected ? stylesModule.brutalistChipActive : ''} ${
                    !isSelected && count === 0 ? stylesModule.brutalistChipEmpty : ''
                  }`}
                  style={{
                    ...styles.chip,
                    ...(isSelected ? styles.chipActive : {}),
                  }}
                >
                  {isSelected ? <HiCheck aria-hidden="true" /> : <HiTag aria-hidden="true" />}
                  <span>{l.name}</span>
                  <span className={stylesModule.chipCount}>{count}</span>
                </button>
              );
            })}
          </div>

          {labelFilter.length > 0 && (
            <div className={stylesModule.activeFilterBar} role="status" aria-live="polite">
              <span className={stylesModule.activeFilterLabel}>
                Showing {visible.length} of {documents.length} matching:
              </span>
              <div className={stylesModule.activeFilterTokens}>
                {labelFilter.map((lid) => {
                  const lbl = activeLabels.find((x) => x.id === lid);
                  return (
                    <button
                      key={lid}
                      type="button"
                      onClick={() => setLabelFilter((prev) => prev.filter((x) => x !== lid))}
                      className={stylesModule.activeFilterToken}
                      title={`Remove ${lbl?.name || lid} filter`}
                    >
                      <span>{lbl?.name || lid}</span>
                      <HiX aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>


      {/* ── List ── */}
      {booting ? (
        <p style={styles.helper}>Preparing the archive…</p>
      ) : visible.length === 0 ? (
        <div style={styles.empty}>
          <p>{documents.length === 0 ? 'No documents yet. Upload the first one above.' : 'No documents match the selected filters.'}</p>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setTerm('');
                setStatusFilter('');
                setLabelFilter([]);
              }}
              className={stylesModule.btnSecondary}
              style={{ ...styles.secondary, marginTop: '0.75rem' }}
            >
              <HiX aria-hidden="true" /> Reset all filters
            </button>
          )}
        </div>
      ) : (
        visible.map((document) => {
          const isOpen = openId === document.id;
          const isDocAnalyzing =
            (document.aiState === 'processing' || autoAnalyseId === document.id) &&
            document.aiState !== 'ready_for_review' &&
            document.aiState !== 'approved';

          return (
            <div key={document.id} className={stylesModule.docRow} style={styles.row}>
              <div style={styles.rowHeader}>
                <div style={styles.rowMain}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                    <strong
                      className={stylesModule.docRowTitle}
                      style={{ ...styles.rowTitle, cursor: 'pointer' }}
                      onClick={() => setModalDocId(document.id)}
                      title="Click to view details & edit metadata"
                    >
                      {document.title}
                    </strong>
                    <span
                      className={stylesModule.docRefBadge}
                      style={{
                        fontSize: '0.72rem',
                        fontFamily: 'monospace',
                        color: T.accent,
                        backgroundColor: 'rgba(99, 102, 241, 0.1)',
                        padding: '0.15rem 0.45rem',
                        borderRadius: '4px',
                        fontWeight: 600,
                        border: '1px solid rgba(99, 102, 241, 0.25)',
                      }}
                      title="Auto-generated Document ID"
                    >
                      {document.documentNumber || `DOC-${(document.documentDate ? document.documentDate.replace(/-/g, '') : 'REF')}-${document.id.slice(0, 6).toUpperCase()}`}
                    </span>
                  </div>
                  <span className={stylesModule.docRowMeta} style={styles.rowMeta}>
                    {document.originalFileName} · {formatBytes(document.fileSize)} ·{' '}
                    {formatDate(document.documentDate)} · {document.createdByName}
                  </span>
                  {(document.subject || document.agenda || document.summary) && (
                    <p
                      className={stylesModule.docRowSummary}
                      style={{ margin: '0.35rem 0 0.15rem', fontSize: '0.8rem', color: T.textMuted, lineHeight: 1.4, cursor: 'pointer' }}
                      onClick={() => setModalDocId(document.id)}
                      title="Click to view full summary & details in modal"
                    >
                      {document.subject && <span><strong>Subject:</strong> {document.subject} · </span>}
                      {document.agenda && <span><strong>Agenda:</strong> {document.agenda} · </span>}
                      {document.summary && <span><strong>Summary:</strong> {document.summary.length > 180 ? `${document.summary.slice(0, 180)}…` : document.summary}</span>}
                    </p>
                  )}
                  <div style={styles.chipRow}>
                    <span style={statusPill(STATUS_TONE[document.status] || 'neutral')}>
                      {DOC_STATUS_LABELS[document.status] || document.status}
                    </span>
                    {(document.labels || []).map((slug) => (
                      <span key={slug} className={stylesModule.miniChip} style={styles.miniChip}>
                        <HiTag />{' '}
                        {activeLabels.find((l) => l.id === slug)?.name || slug}
                      </span>
                    ))}
                  </div>
                </div>

                <div style={styles.rowActions}>
                  <button
                    type="button"
                    title={
                      document.aiState === 'ready_for_review'
                        ? 'View AI analysis and suggestions'
                        : document.aiState === 'approved'
                          ? 'AI suggestions verified'
                          : isDocAnalyzing
                            ? 'Analysing document with AI…'
                            : 'Analyse this document with AI'
                    }
                    onClick={() => {
                      const nextOpen = openId === document.id ? '' : document.id;
                      setOpenId(nextOpen);
                      if (nextOpen) {
                        loadPreview(document);
                        if (
                          document.aiState !== 'processing' &&
                          (!document.aiSuggestion && !document.aiExtraction) &&
                          document.aiState !== 'approved' &&
                          document.aiState !== 'ready_for_review'
                        ) {
                          setAutoAnalyseId(document.id);
                        }
                      } else {
                        if (autoAnalyseId === document.id) {
                          setAutoAnalyseId('');
                        }
                        setPreviewUrl(null);
                        setPreviewError('');
                        setPreviewLoading(false);
                        setIframeLoaded(false);
                      }
                    }}
                    className={`${stylesModule.actionBtn} ${isDocAnalyzing
                        ? stylesModule.aiTriggerBtnActive
                        : stylesModule.aiTriggerBtn
                      }`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      padding: '0.35rem 0.65rem',
                      borderRadius: '6px',
                      fontSize: '0.78rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                      border: `1px solid ${document.aiState === 'approved'
                          ? '#22c55e'
                          : document.aiState === 'ready_for_review'
                            ? '#3b82f6'
                            : 'rgba(99, 102, 241, 0.6)'
                        }`,
                      backgroundColor:
                        document.aiState === 'approved'
                          ? 'rgba(34, 197, 94, 0.15)'
                          : document.aiState === 'ready_for_review'
                            ? 'rgba(59, 130, 246, 0.18)'
                            : 'rgba(99, 102, 241, 0.15)',
                      color:
                        document.aiState === 'approved'
                          ? '#4ade80'
                          : document.aiState === 'ready_for_review'
                            ? '#93c5fd'
                            : '#a5b4fc',
                      transition: 'all 0.15s ease-in-out',
                    }}
                  >
                    {isDocAnalyzing ? (
                      <span className={stylesModule.spinningCircle} />
                    ) : (
                      <HiSparkles style={{ fontSize: '0.95rem' }} />
                    )}
                    <span>
                      {document.aiState === 'ready_for_review'
                        ? 'Review AI'
                        : document.aiState === 'approved'
                          ? 'AI Verified'
                          : isDocAnalyzing
                            ? 'Analysing…'
                            : 'Analyze'}
                    </span>
                  </button>

                  <IconBtn title="Preview document" onClick={() => openPreviewModal(document)}>
                    {previewDoc?.id === document.id && previewLoading ? (
                      <span className={stylesModule.spinningCircle} />
                    ) : (
                      <HiEye />
                    )}
                  </IconBtn>
                  <IconBtn title="Download" onClick={() => download(document)}>
                    {downloadingDocId === document.id ? (
                      <span className={stylesModule.spinningCircle} />
                    ) : (
                      <HiDownload />
                    )}
                  </IconBtn>
                  {document.mongoFileId && (() => {
                    const driveMeta = driveStatusById[document.id];
                    const isChecking = openingDriveDocId === document.id && driveMeta?.state === 'checking';
                    const isSyncing = openingDriveDocId === document.id && driveMeta?.state === 'syncing';
                    const isSynced = driveMeta?.state === 'synced';
                    const isFailed = driveMeta?.state === 'failed';
                    const isBusy = openingDriveDocId === document.id;
                    return (
                      <button
                        type="button"
                        disabled={isBusy}
                        title={
                          isSyncing
                            ? 'Automatically uploading a copy to Google Drive (Documents)…'
                            : isChecking
                              ? 'Checking Google Drive mirror…'
                              : isSynced
                                ? 'Open synced copy in Google Drive'
                                : isFailed
                                  ? 'Sync failed — Ask Permission to access Google Drive first, or click to retry'
                                  : 'Open in Google Drive (auto-syncs to Drive if not mirrored yet)'
                        }
                        onClick={() => handleOpenInDrive(document)}
                        className={`${stylesModule.driveActionBtn} ${
                          isBusy
                            ? stylesModule.driveActionBtnBusy
                            : isSynced
                              ? stylesModule.driveActionBtnSynced
                              : isFailed
                                ? stylesModule.driveActionBtnFailed
                                : ''
                        }`}
                      >
                        {isBusy ? (
                          <span className={stylesModule.spinningCircle} aria-hidden="true" />
                        ) : isSynced ? (
                          <HiCheckCircle aria-hidden="true" />
                        ) : isFailed ? (
                          <HiExclamationCircle aria-hidden="true" />
                        ) : (
                          <HiExternalLink aria-hidden="true" />
                        )}
                        <span>
                          {isSyncing
                            ? 'Syncing…'
                            : isChecking
                              ? 'Checking…'
                              : isSynced
                                ? 'In Drive'
                                : isFailed
                                  ? 'Ask Permission'
                                  : 'Drive'}
                        </span>
                      </button>
                    );
                  })()}
                  <IconBtn
                    title="View details & edit"
                    onClick={() => setModalDocId(document.id)}
                  >
                    <HiPencil />
                  </IconBtn>
                  <IconBtn
                    title="Delete"
                    danger
                    onClick={() => setConfirmDelete(confirmDelete === document.id ? null : document.id)}
                  >
                    {deletingDocId === document.id ? (
                      <span className={stylesModule.spinningCircle} />
                    ) : (
                      <HiTrash />
                    )}
                  </IconBtn>
                </div>
              </div>

              {confirmDelete === document.id && (
                <div style={styles.confirmBox}>
                  <p style={styles.confirmText}>
                    Delete “{document.title}” and its original file? This cannot be undone.
                  </p>
                  <button
                    onClick={() => remove(document)}
                    disabled={busy}
                    className={stylesModule.btnDanger}
                    style={styles.danger}
                  >
                    {deletingDocId === document.id ? (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                        <span className={stylesModule.spinningCircleWhite} /> Deleting…
                      </span>
                    ) : (
                      'Yes, delete'
                    )}
                  </button>
                  <button onClick={() => setConfirmDelete(null)} className={stylesModule.btnSecondary} style={styles.secondary}>
                    Keep it
                  </button>
                </div>
              )}

              {isOpen && (
                <div style={styles.rowBody}>
                  {/* No onChanged: the Firestore listener keeps `document`
                      current, so the panel re-renders on its own. */}
                  <DocumentAnalysis
                    document={document}
                    labels={labels}
                    onMessage={say}
                    autoAnalysing={autoAnalyseId === document.id}
                    onAnalyzed={() => {
                      setAutoAnalyseId('');
                      setUploadStepState('');
                    }}
                  />
                </div>
              )}
            </div>
          );
        })
      )}

      {/* Modal Dialog for Summary & Edit Section */}
      <DocumentDetailModal
        isOpen={Boolean(activeModalDoc)}
        document={activeModalDoc}
        labels={labels}
        onClose={() => setModalDocId(null)}
        onSave={handleSaveModalDoc}
        saving={modalSaving}
        onSay={say}
        onOpenPreview={openPreviewModal}
      />

      {/* Modal Dialog for Document Preview */}
      <DocumentPreviewModal
        isOpen={Boolean(previewDoc)}
        document={previewDoc}
        previewUrl={previewUrl}
        previewLoading={previewLoading}
        previewError={previewError}
        previewProgress={previewProgress}
        iframeLoaded={iframeLoaded}
        onClose={closePreviewModal}
        onRetry={(doc) => loadPreview(doc, true)}
        onDownload={download}
        onOpenInDrive={handleOpenInDrive}
        onIframeLoad={(loaded, errorMsg) => {
          setIframeLoaded(loaded);
          setPreviewLoading(false);
          if (errorMsg) setPreviewError(errorMsg);
        }}
      />
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <label style={styles.field}>
      <span style={styles.label}>{label}</span>
      {children}
      {hint && <span style={styles.hint}>{hint}</span>}
    </label>
  );
}

function Stat({ label, value, tone }) {
  const circleClass =
    tone === 'pending'
      ? stylesModule.statCirclePending
      : tone === 'approved'
        ? stylesModule.statCircleApproved
        : '';

  return (
    <div className={stylesModule.statBox} style={styles.stat}>
      <span className={stylesModule.statBoxLabel} style={styles.statLabel}>{label}</span>
      <span
        className={`${stylesModule.statBoxVal} ${circleClass}`.trim()}
        style={styles.statValue}
      >
        {value}
      </span>
    </div>
  );
}

function IconBtn({ title, onClick, danger, children }) {
  return (
    <button title={title} onClick={onClick} style={{ ...styles.iconBtn, ...(danger ? styles.iconBtnDanger : {}) }}>
      {children}
    </button>
  );
}

// ════════════════════════════════════════════════════════════
// Styles — theme tokens, so the archive follows the active theme.
// ════════════════════════════════════════════════════════════
const styles = {
  page: { ...S.page, backgroundColor: 'transparent' },
  header: { display: 'flex', gap: '1rem', alignItems: 'flex-start', marginBottom: '1.5rem' },
  headerIcon: { fontSize: '2.4rem', color: T.accent, flexShrink: 0 },
  title: { fontSize: '1.8rem', color: T.text, margin: 0, fontWeight: 'bold' },
  subtitle: { fontSize: '0.9rem', color: T.textSoft, marginTop: '0.3rem' },

  banner: (tone) => ({
    ...(typeof statusBanner === 'function' ? statusBanner(tone) : {}),
    position: 'relative',
  }),
  storageNotice: {
    backgroundColor: T.infoLight,
    color: T.info,
    border: `1px solid ${T.info}`,
    padding: '0.8rem 1rem',
    borderRadius: '0.5rem',
    fontSize: '0.85rem',
    marginBottom: '1rem',
    lineHeight: '1.6',
  },
  bannerClose: {
    marginLeft: 'auto',
    background: 'transparent',
    border: 'none',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: '1rem',
  },

  stats: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: '1rem',
    marginBottom: '1.5rem',
  },
  stat: {
    backgroundColor: T.bgCard,
    border: `1px solid ${T.borderSoft}`,
    borderRadius: '0.8rem',
    padding: '1rem',
    display: 'flex',
    flexDirection: 'column',
    gap: '0.25rem',
  },
  statLabel: {
    color: T.textSoft,
    fontSize: '0.72rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
  },
  statValue: { color: T.text, fontSize: '1.5rem', fontWeight: 'bold' },

  card: { ...S.card, padding: '1.5rem' },
  sectionTitle: {
    ...S.sectionTitle,
    fontSize: '1.1rem',
    display: 'flex',
    alignItems: 'center',
    gap: '0.5rem',
  },

  formGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '1rem',
    marginBottom: '1rem',
  },
  field: { display: 'flex', flexDirection: 'column', gap: '0.35rem' },
  label: { ...S.label, marginBottom: 0 },
  hint: { color: T.warning, fontSize: '0.72rem' },
  input: { ...S.input, width: '100%' },

  labelRow: { display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1rem' },
  chipRow: { display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' },
  chip: {
    padding: '0.3rem 0.7rem',
    borderRadius: '50px',
    border: `1px solid ${T.border}`,
    backgroundColor: T.bgTertiary,
    color: T.textSoft,
    fontSize: '0.75rem',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.25rem',
  },
  chipActive: {
    backgroundColor: T.accentLight,
    borderColor: T.accent,
    color: T.accent,
    fontWeight: 'bold',
  },
  miniChip: {
    padding: '0.15rem 0.5rem',
    borderRadius: '50px',
    backgroundColor: T.bgTertiary,
    color: T.textSoft,
    fontSize: '0.68rem',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.2rem',
  },

  uploadStep: {
    marginBottom: '1.2rem',
    padding: '1rem',
    borderRadius: '0.7rem',
    border: `1px solid ${T.borderSoft}`,
    backgroundColor: T.bgTertiary,
  },
  stepHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.6rem',
    marginBottom: '0.8rem',
  },
  stepNumber: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '1.8rem',
    height: '1.8rem',
    borderRadius: '50%',
    backgroundColor: T.accent,
    color: T.textOnAccent,
    fontSize: '0.85rem',
    fontWeight: 'bold',
  },
  stepTitle: {
    color: T.text,
    fontSize: '0.95rem',
    fontWeight: 'bold',
  },
  dropRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '0.8rem',
    flexWrap: 'wrap',
  },
  fileInput: { color: T.text, fontSize: '0.85rem', maxWidth: '100%' },
  fileNote: { color: T.textSoft, fontSize: '0.78rem' },
  selectedFile: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.8rem',
    padding: '0.8rem',
    borderRadius: '0.6rem',
    border: `2px solid ${T.success}`,
    backgroundColor: T.successLight,
  },
  fileInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: '0.2rem',
  },
  fileSize: {
    color: T.textSoft,
    fontSize: '0.78rem',
  },
  errorText: { color: T.error, fontSize: '0.85rem', margin: '0.4rem 0' },
  helper: { color: T.textSoft, fontSize: '0.85rem', padding: '1rem 0' },
  progressNote: { color: T.textSoft, fontSize: '0.85rem' },

  actionRow: { display: 'flex', gap: '0.8rem', alignItems: 'center', flexWrap: 'wrap' },
  primary: { ...S.primaryButton, minWidth: 0, padding: '0.8rem 1.5rem', display: 'inline-flex', alignItems: 'center', gap: '0.4rem' },
  secondary: {
    ...S.secondaryButton,
    padding: '0.5rem 1rem',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.3rem',
    fontSize: '0.85rem',
  },
  danger: {
    padding: '0.5rem 1rem',
    backgroundColor: T.error,
    color: T.textOnAccent,
    border: 'none',
    borderRadius: '50px',
    fontWeight: 'bold',
    cursor: 'pointer',
  },

  filterRow: {
    display: 'grid',
    gridTemplateColumns: '1fr auto auto',
    gap: '0.8rem',
    alignItems: 'center',
    marginBottom: '1rem',
  },
  searchWrap: { position: 'relative' },
  searchIcon: {
    position: 'absolute',
    left: '0.7rem',
    top: '50%',
    transform: 'translateY(-50%)',
    color: T.textMuted,
    pointerEvents: 'none',
  },

  row: {
    backgroundColor: T.bgCard,
    border: `1px solid ${T.borderSoft}`,
    borderRadius: '0.9rem',
    padding: '1.1rem',
    marginBottom: '0.8rem',
  },
  rowHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '1rem',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
  },
  rowMain: { display: 'flex', flexDirection: 'column', gap: '0.35rem', flex: '1 1 320px' },
  rowTitle: { color: T.text, fontSize: '1.02rem' },
  rowMeta: { color: T.textSoft, fontSize: '0.78rem' },
  rowActions: { display: 'flex', gap: '0.4rem' },
  iconBtn: {
    backgroundColor: 'transparent',
    border: `1px solid ${T.border}`,
    borderRadius: '6px',
    padding: '0.35rem 0.5rem',
    color: T.textSoft,
    cursor: 'pointer',
  },
  iconBtnDanger: { color: T.error, borderColor: T.error },

  confirmBox: {
    marginTop: '0.8rem',
    padding: '0.8rem',
    borderRadius: '0.6rem',
    backgroundColor: T.errorLight,
    display: 'flex',
    gap: '0.8rem',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  confirmText: { color: T.error, fontSize: '0.85rem', margin: 0, flex: '1 1 240px' },

  rowBody: { marginTop: '1rem', paddingTop: '1rem', borderTop: `1px solid ${T.borderSoft}` },

  empty: {
    ...S.card,
    textAlign: 'center',
    color: T.textSoft,
  },
};

export default DocumentDashboard;