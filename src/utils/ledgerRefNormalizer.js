/**
 * ledgerRefNormalizer.js
 * Canonical Reference Number generator & validator for the Append-Only Financial Ledger.
 *
 * Normalized Format:
 *   POOL-TYPE-YYYY-XXXX
 *   - POOL: PPMP | FSG | IGF | IGP | FIN
 *   - TYPE: IN | EXP | REV | XFR | ADJ
 *   - YYYY: 4-digit calendar year (e.g. 2026)
 *   - XXXX: 4-char unambiguous uppercase alphanumeric code (Crockford-safe: omits 0/O/1/I)
 *
 * Applies strictly to NEW ledger entries. Historical / legacy reference numbers
 * (e.g. TXN-..., IGF-ORD-..., INV-..., REV-TXN-...) are never mutated.
 */

import { TOP_LEVEL_FUNDS, TRANSACTION_TYPES } from './financeConstants.js';

export const LEDGER_REF_POOLS = Object.freeze({
  PPMP: 'PPMP',
  FSG: 'FSG',
  IGF: 'IGF',
  IGP: 'IGP',
  FIN: 'FIN',
});

export const LEDGER_REF_TYPES = Object.freeze({
  IN: 'IN',
  EXP: 'EXP',
  REV: 'REV',
  XFR: 'XFR',
  ADJ: 'ADJ',
});

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;

export const NORMALIZED_LEDGER_REF_REGEX =
  /^(PPMP|FSG|IGF|IGP|FIN)-(IN|EXP|REV|XFR|ADJ)-(\d{4})-([A-HJ-NP-Z2-9]{4})$/;

/**
 * Resolves a fund account ID or fund category to its canonical ledger pool prefix.
 */
export function resolveLedgerRefPool({ fundAccountId = '', fundCategory = '' } = {}) {
  const id = String(fundAccountId || '').trim().toLowerCase();
  const cat = String(fundCategory || '').trim().toUpperCase();

  if (
    id === 'fund_fiscal_year_budget' ||
    cat === TOP_LEVEL_FUNDS.FISCAL_YEAR_BUDGET ||
    cat === 'PPMP' ||
    cat === 'FISCAL'
  ) {
    return LEDGER_REF_POOLS.PPMP;
  }

  if (
    id === 'fund_fsg_remittance' ||
    cat === TOP_LEVEL_FUNDS.FSG_REMITTANCE ||
    cat === 'FSG'
  ) {
    return LEDGER_REF_POOLS.FSG;
  }

  if (id === 'fund_igf_main' || cat === TOP_LEVEL_FUNDS.IGF) {
    return LEDGER_REF_POOLS.IGF;
  }

  if (id === 'fund_igp_main' || cat === TOP_LEVEL_FUNDS.IGP) {
    return LEDGER_REF_POOLS.IGP;
  }

  return LEDGER_REF_POOLS.FIN;
}

/**
 * Resolves a transaction type (or explicit reversal flag) to its canonical ledger type code.
 */
export function resolveLedgerRefType({ transactionType = '', isReversal = false } = {}) {
  if (isReversal) return LEDGER_REF_TYPES.REV;

  const type = String(transactionType || '').trim().toLowerCase();

  if (type === TRANSACTION_TYPES.REVERSAL || type === 'rev') {
    return LEDGER_REF_TYPES.REV;
  }
  if (
    type === TRANSACTION_TYPES.RECEIPT ||
    type === TRANSACTION_TYPES.COLLECTION ||
    type === 'inflow' ||
    type === 'in'
  ) {
    return LEDGER_REF_TYPES.IN;
  }
  if (
    type === TRANSACTION_TYPES.EXPENSE ||
    type === TRANSACTION_TYPES.PAYMENT ||
    type === TRANSACTION_TYPES.REFUND ||
    type === 'disbursement' ||
    type === 'exp'
  ) {
    return LEDGER_REF_TYPES.EXP;
  }
  if (type === TRANSACTION_TYPES.TRANSFER || type === 'xfr') {
    return LEDGER_REF_TYPES.XFR;
  }
  if (type === TRANSACTION_TYPES.ADJUSTMENT || type === 'adj') {
    return LEDGER_REF_TYPES.ADJ;
  }

  return LEDGER_REF_TYPES.EXP;
}

/**
 * Resolves a 4-digit posting year from an explicit year, Date, or current clock.
 */
export function resolveLedgerRefYear({ year = null, date = null } = {}) {
  const explicit = Number(year);
  if (Number.isInteger(explicit) && explicit >= 2000 && explicit <= 9999) {
    return String(explicit);
  }
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return String(d.getFullYear());
}

function generateShortCode(length = CODE_LENGTH) {
  const alphabetLen = CODE_ALPHABET.length;
  let out = '';

  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    const bytes = new Uint8Array(length);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < length; i += 1) {
      out += CODE_ALPHABET[bytes[i] % alphabetLen];
    }
    return out;
  }

  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[Math.floor(Math.random() * alphabetLen)];
  }
  return out;
}

/**
 * Generates a normalized Append-Only Financial Ledger reference number:
 *   POOL-TYPE-YYYY-XXXX (e.g. PPMP-EXP-2026-4K9M, IGF-IN-2026-7M2P, FSG-IN-2026-3R6W, IGP-REV-2026-9H4T)
 */
export function generateNormalizedLedgerRef({
  fundAccountId = '',
  fundCategory = '',
  transactionType = '',
  isReversal = false,
  year = null,
  date = null,
} = {}) {
  const pool = resolveLedgerRefPool({ fundAccountId, fundCategory });
  const type = resolveLedgerRefType({ transactionType, isReversal });
  const yyyy = resolveLedgerRefYear({ year, date });
  const code = generateShortCode(CODE_LENGTH);
  return `${pool}-${type}-${yyyy}-${code}`;
}

/**
 * Returns true if the given reference string conforms to the canonical POOL-TYPE-YYYY-XXXX format.
 */
export function isNormalizedLedgerRef(refNumber) {
  return NORMALIZED_LEDGER_REF_REGEX.test(String(refNumber || '').trim());
}

export default {
  LEDGER_REF_POOLS,
  LEDGER_REF_TYPES,
  NORMALIZED_LEDGER_REF_REGEX,
  resolveLedgerRefPool,
  resolveLedgerRefType,
  resolveLedgerRefYear,
  generateNormalizedLedgerRef,
  isNormalizedLedgerRef,
};
