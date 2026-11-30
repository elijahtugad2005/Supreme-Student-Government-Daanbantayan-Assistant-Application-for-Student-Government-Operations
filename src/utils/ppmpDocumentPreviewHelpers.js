/**
 * Pure helpers for resolving and previewing an attached Resolution document
 * inside the Finance PPMP Inspector Drawer.
 *
 * Ensures legacy PPMPs (with resolution text only) and linked PPMPs
 * (with resolutionDocumentId) both resolve cleanly, and guarantees all
 * inline preview fetches preserve the blob-lifecycle & error-reporting fixes.
 */

const PLACEHOLDER_RESOLUTION_STRINGS = new Set([
  '',
  'n/a',
  'na',
  'none',
  'null',
  'undefined',
  'approved allocation',
  'ppmp',
  'draft',
  'pending',
]);

const normalizeResolutionText = (value) =>
  String(value || '')
    .replace(/^resolution\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

/**
 * Extract the linked Firestore Document ID from a PPMP allocation record
 * (checking both top-level and `item.raw` normalized payload).
 */
export function extractPpmpResolutionDocId(item) {
  if (!item || typeof item !== 'object') return null;
  const candidate = item.resolutionDocumentId ?? item.raw?.resolutionDocumentId ?? null;
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolve the attached Resolution document from the loaded document repository list.
 *
 * Precedence:
 *  1. Exact match by `resolutionDocumentId` (top-level or `item.raw.resolutionDocumentId`).
 *  2. Normalized match against `documentNumber` or `title` using `item.resolution` / `item.raw.resolutionRef`
 *     (supports legacy PPMPs created before explicit document-ID linking).
 */
export function resolveAttachedPpmpDocument(item, documents = []) {
  if (!item || !Array.isArray(documents) || documents.length === 0) return null;

  const docId = extractPpmpResolutionDocId(item);
  if (docId) {
    const exactById = documents.find((d) => d && d.id === docId);
    if (exactById) return exactById;
  }

  const rawRef = item.resolution || item.raw?.resolution || item.raw?.resolutionRef || '';
  const target = normalizeResolutionText(rawRef);
  if (!target || target.length < 3 || PLACEHOLDER_RESOLUTION_STRINGS.has(target)) {
    return null;
  }

  const byNumber = documents.find(
    (d) => d && normalizeResolutionText(d.documentNumber) === target
  );
  if (byNumber) return byNumber;

  const byTitle = documents.find(
    (d) => d && normalizeResolutionText(d.title) === target
  );
  return byTitle || null;
}

/**
 * Canonical preview request options for PPMP Inspector inline document reading.
 * Preserves all verified Document Preview bug fixes:
 *  - `disposition: 'inline'` (not legacy `{ download: true }`)
 *  - `freshBlobUrl: true` (mints guaranteed-live blob: URL from cached bytes on close/reopen)
 *  - `throwOnError: true` (surfaces actionable 401/403/404/network errors instead of silent failure)
 */
export function buildInspectorPreviewRequestOptions(force = false) {
  return {
    disposition: 'inline',
    fresh: Boolean(force),
    freshBlobUrl: true,
    throwOnError: true,
  };
}
