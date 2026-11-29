# SSG Office Assistant — Student Government Administrative System

A full-stack **React 19 + Firebase + Node/Express (MongoDB GridFS & Google Drive)** administrative platform built for student government operations: Financial Governance & General Ledger, IGP Projects & Campus Lockers, Inventory & Consumables, AI-Assisted Document Archive, TechnoCares (Death Aid), Classroom Rosters, Merchandise Commerce, Announcements & Telegram Broadcasts, and Institutional Audit Trails.

**Institution:** Cebu Technological University — Daanbantayan Campus

---

## Core Modules

### 1. Financial Governance, General Ledger & PPMP Matrix
- **Four segregated fund pools**: Fiscal Year Budget, FSG Remittance, Income-Generating Fund (IGF), and Income-Generating Projects (IGP) — all tracked in **integer centavos** to eliminate floating-point drift.
- **Append-Only Financial Ledger**: Immutable chronological running balance trail (`Before → After`) with multi-pool filters (`PPMP`, `IGF`, `IGP`), direction filters (`All`, `Expenses Only`, `Inflows Only`), double-entry transfers, and authorized reversals.
- **PPMP Procurement Matrix**: Budget allocation programming, status tracking (`Fresh`, `Partially Used`, `Depleted`, `Archived`), resolution linking, and Google Sheets finance synchronization.
- **Receipt Archiving**: Uploaded receipt images/PDFs are stored in MongoDB GridFS and mirrored to the shared Google Drive **`Receipts`** folder named `<ITEM NAME> - Receipts.<ext>`.

### 2. IGP Projects & Campus Lockers
- **Campus Lockers (30 Units)**: 15 Hospitality Management (HM) + 15 Education Building lockers with dynamic monthly rates, lease assignment, release/vacate tracking, and campus map navigation.
- **Vending Machine & Custom IGP Projects**: Cash-box collection logging with automatic ledger posting and unified visibility of both ledger-linked and legacy `igpCollections` inflows in the Financial Ledger.

### 3. Inventory & Consumable Expenses
- Physical asset registry with procurement debiting against IGF/IGP, borrowing/return tracking, low-stock alerts, and receipt uploads mirrored to Google Drive **`Receipts`**.
- Dedicated **Consumable / Food Expense** dialog for non-borrowable event supplies and meals.

### 4. Document Repository & AI Intelligence
- **Hybrid Cloud Storage**: Primary binaries in **MongoDB GridFS** (via `backend/`) with automatic **Google Drive** backup mirroring (`Documents` and `Receipts` subfolders), plus local IndexedDB fallback for offline development.
- **Zero-Token-Leak Previews & Downloads**: Client fetches binaries strictly via `Authorization: Bearer <token>` and serves same-origin `blob:` Object URLs (query-string `?token=` auth is blocked globally across all Express endpoints).
- **Automated AI Extraction**: Gemini primary with OpenRouter fallback extracts title, document number, date, summary, subject, agenda, author, and signatory checklists. Authors are excluded from signatory checklists, and all AI outputs require human confirmation.

### 5. TechnoCares (Death Aid) & Classroom Roster Registry
- **Classroom Rosters**: Flexible CSV, XLSX, XLS, TXT, JPEG, and PNG importer with content-based column detection, duplicate/mismatch checks, officer verification, and version history.
- **TechnoCares (Death Aid)**: Per-section collection recording with automatic total calculation, placeholder section support for unverified sections, discrepancy tracking, verification removal/denial, and beneficiary payout release with photo evidence.

### 6. Commerce, Announcements, Calendar & Audit Trail
- **Commerce & Pre-Orders**: Merchandise catalog with variation pricing, order tracking, stock reconciliation, and centralized Google Sheets order sync.
- **Announcements & News**: Composer with banner uploads, Latest News display, Interactive Campus Calendar, and server-side **Telegram Bot Proxy** for Faculty and All Mayors channels.
- **Security & RBAC**: 17 canonical officer/member roles, per-user permission overrides, Firestore & Storage security rules, token-revocation checks, and immediate lockout for deactivated accounts (`isActive: false`).

---

## Setup & Local Development

### 1. Install Dependencies

```bash
npm install
cd backend && npm install && cd ..
cd functions && npm install && cd ..
```

### 2. Configure Environment Variables

Copy the example files and fill in your credentials (**never commit `.env`, `.env.local`, or service account JSON files**):

```bash
copy .env.example .env.local
copy backend\.env.example backend\.env
copy functions\.env.example functions\.env
```

#### Frontend (`.env.local` / Vercel / GitHub Pages)
- `VITE_FIREBASE_*` — Firebase web app configuration
- `VITE_FILE_STORE=mongodb` — Use MongoDB GridFS backend (`local` defaults to device-only IndexedDB)
- `VITE_MONGODB_BACKEND_URL` — Deployed Express backend URL (e.g., `http://localhost:3000` locally)

#### Backend (`backend/.env` / Render / Railway / Fly.io)
- **Required**:
  - `FIREBASE_SERVICE_ACCOUNT` *(JSON or base64-encoded service account; or split `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`)*
  - `MONGODB_URI` *(optional: `MONGODB_DATABASE=ssg_documents`, `MONGODB_BUCKET_NAME=documents`)*
- **Recommended**:
  - `ALLOWED_ORIGINS` *(comma-separated frontend URLs for CORS)*
  - `NODE_ENV=production`
  - `GEMINI_API_KEY` and/or `OPENROUTER_API_KEY`
  - `TELEGRAM_BOT_TOKEN`, `TELEGRAM_FACULTY_CHAT_ID`, `TELEGRAM_MAYORS_CHAT_ID`
- **Optional (Google Drive Mirror)**:
  - OAuth mode: `GOOGLE_DRIVE_OAUTH_CLIENT_ID`, `GOOGLE_DRIVE_OAUTH_CLIENT_SECRET`, `GOOGLE_DRIVE_OAUTH_REFRESH_TOKEN`
  - Service Account mode: `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON` (or `GOOGLE_DRIVE_KEY_FILE`) + `GOOGLE_DRIVE_FOLDER_ID`

On startup, `backend/server.js` automatically prints a secret-safe **`[DeployCheck]`** table showing `SET` / `MISSING` status for every required variable and runs a live MongoDB ping.

### 3. Run Locally

```bash
npm run dev                  # Frontend (Vite)
cd backend && npm run dev    # Express Backend (GridFS, AI, Drive, Telegram)
npm run emulators            # Optional: Firebase local emulators
```

---

## Deployment

### Firebase Rules & Indexes
```bash
npx firebase deploy --only firestore:rules --project ssg-prototype
npx firebase deploy --only firestore:indexes --project ssg-prototype
npx firebase deploy --only storage:rules --project ssg-prototype
```

### Production Frontend Build
```bash
npm run build
```

---

## Verification & TDD Scripts

| Command | Coverage |
|---|---|
| `npm run build` | Vite production bundle verification |
| `npm run test:doc-view-download` | Document `storageType` routing, MIME inline preview, error propagation, cache hygiene |
| `npm run test:doc-token-security` | Global `?token=` JWT rejection, `blob:` downloads, `drive-sync` RBAC |
| `npm run test:doc-ai-security` | Document Archive, GridFS delete, and AI Express RBAC |
| `npm run test:igp-collections-sync` | IGP KPI uppercase normalization & unlinked IGP ledger inflow synchronization |
| `npm run test:igp-ledger` | IGP fund reconciliation & reversal invariants |
| `npm run test:igp-projects` | Vending, Campus Lockers, and Custom IGP workflows |
| `npm run test:finance-diagnostics` | Full Finance diagnostics, 200-permutation fuzz invariants, and Firestore rules |
| `npm run test:finance-transfer` | Double-entry transfer & reversal conservation |
| `npm run test:security-hardening` | Deactivated account lockout, Calendar RBAC, and rules hardening |
| `npm run test:storage-rules` | Firebase Storage MIME & file-size rule enforcement |
| `npm run test:telegram` | Server-side Telegram broadcast proxy & RBAC |
| `npm run test:technocares` | Death Aid placeholder sections, calculations, and release proof |
| `npm run test:auth-rbac` | Route RBAC, permission overrides, and signup hardening |
| `npm run test:ai` | AI prompt, parsing, and Cloud Functions startup checks |
| `npm run test:filestore` | Local IndexedDB store round-trip & Object URL revocation |

---

## Project Structure

```text
src/
  components/
    Finance/                 FundGovernance, PPMPMatrix, IgpProjectManager, BudgetAnalytics
    InventoryDashboard/      InventoryManagement, ConsumableExpenseDialog
    Document/                DocumentDashboard, DocumentPreviewModal, DocumentDetailModal, DocumentAnalysis
    DeathAid.jsx             TechnoCares Death Aid & Beneficiary release
    ClassUpload.jsx          Classroom roster registry & verification
    Announcement.jsx         News, Announcements & Telegram publishing
    AuditTrail/              Standardized institutional audit logs
    UserManagement/          Roles, per-user overrides & account status
  services/
    financeService.js        General Ledger, fund accounts, receipt uploads
    igpProjectService.js     Campus lockers, vending & custom IGP collections
    documentService.js       Document CRUD & storageType-aware URL dispatch
    fileStore/               mongoStore (blob URLs), firebaseStore, localStore, driveStore
    telegramService.js       Backend Telegram broadcast proxy client
  utils/
    financeLedgerReconciliation.js  Double-entry deltas & authoritative balance math
    ledgerRunningBalance.js         Chronological trail, pool filters & unlinked IGP rows
    budgetAnalyticsHelpers.js       KPI stats, enterprise charts & IGP metrics
    permissions.js                  17-role matrix & route guards
backend/
  server.js                  Express API server & startup diagnostics
  middleware/auth.js         Bearer-only Firebase JWT verification & RBAC
  routes/                    documents.js, ai.js, telegram.js
  services/                  mongodb.js, firebase-admin.js, driveSync.js
  utils/                     gridfs.js, startupDiagnostics.js, errorSanitizer.js
functions/                   Firebase Cloud Functions (optional Blaze deployment)
scripts/                     Automated TDD, security, and emulator verification suites
Paperworks/                  Capstone manuscript, figures, and research documentation
```

---

## Contributors

**Elijah Tugad** — Developer & Designer

---

_Last updated: November 2026_
