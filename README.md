# Initial Stock Upload

React/TypeScript UI and Express/TypeScript backend for CAP Initial Stock Upload v1.0.3. The existing screen and multipart file-upload interface are preserved. The backend converts the file to nested CAP JSON.

**Safe default: validation only.** Actual stock posting is disabled. This repository does not grant SAP permission, qualify new business scope, or enable the deployed CAP posting gate.

## Local setup

Use **Node.js 24 LTS** (built-in SQLite) and npm.

~~~sh
npm ci
npm ci --prefix server
npm ci --prefix client
~~~

Copy server/.env.example to server/.env and client/.env.example to client/.env. Fill server values privately. Both .env files and the SQLite journal are ignored by Git. Never commit credentials, user tokens, Excel business files or real SAP responses.

Existing variables PORT, CORS_ORIGIN, OAUTH_TOKEN_URL, INITIAL_STOCK_UPLOAD_CLIENT_ID, INITIAL_STOCK_UPLOAD_CLIENT_SECRET, VALIDATE_UPLOAD_URL, VALIDATE_UPLOAD_IN_SAP_URL, STOCK_UPLOAD_URL and MAX_UPLOAD_SIZE_MB remain supported. INITIAL_STOCK_UPLOAD_URL remains a compatibility alias. CAP action URLs must share the same HTTPS service root. Redirects are rejected.

QUALIFIED_POSTING_FIXTURE_ID is obsolete and is not read. Replace it with:

| Setting | Purpose |
|---|---|
| STOCK_UPLOAD_POSTING_ENABLED=false | Owner-controlled release gate; disabled unless exactly true. Not a per-file fixture ID. |
| AUTH_ISSUER, AUTH_AUDIENCE, AUTH_JWKS_URL | Verify user JWT signature, issuer, audience, expiry and subject using RS256/HTTPS signing keys. No unsigned-token or browser-role fallback. |
| AUTH_VALIDATOR_SCOPE, AUTH_POSTER_SCOPE | Exact, distinct, fully qualified user scopes. Validation requires Validator; writes also require Poster. |
| SAP_VALIDATION_MAX_AGE_SECONDS=600 | Server validation lifetime; maximum 3600 seconds. |
| STOCK_UPLOAD_JOURNAL_PATH | Private persistent SQLite receipt/attempt database. Keep across restarts. |
| MAX_UPLOAD_SIZE_MB=10 | Server file size limit (configurable, maximum 100 MB); UI uses the same policy. |

The **incoming user identity** and **outbound CAP service credentials** are separate. Configure a trusted identity provider and assign user scopes there. Never infer posting access from confirmation, a browser field, an unsigned JWT or possession of the server's CAP credentials. The CAP OAuth client also needs appropriate API scopes; CAP independently checks authorization and its posting gate. This PR does not provision roles or change deployed permissions.

~~~sh
npm run dev
~~~

UI: http://localhost:5173
Backend health: http://localhost:5000/api/health

The UI's **User access token** field is for an authorized user bearer token, not a client secret. It stays in memory only. For an existing platform login, call setAccessToken in client/src/services/api.ts from your verified session. Do not save tokens in browser storage. Configure production HTTPS and a specific CORS_ORIGIN.

## Use the screen

1. Connect with an authorized user token. Validator-only users may validate; posting requires Poster plus an approved window.
2. Enter warehouse and posting date. Upload XLSX, CSV or XML.
3. Choose **Validate File Locally**. Inspect the JSON preview. Local success is not SAP validation.
4. Choose **Validate in SAP**. Show SAP messages. VALIDATED_NOT_POSTED means **no stock was created**.
5. Only for a separately authorized actual upload: use an unchanged, recently SAP-validated payload, confirm explicitly and choose **Start Stock Upload**.
6. Display the real CAP result and HU identifiers. **EWM confirmation does not prove asynchronous ERP completion.**
7. After a timeout, 502, uncertain result or duplicate attempt, **do not upload again or replace the UUID**. Use **Read Upload Outcome** and have the owner reconcile EWM/ERP. A 404 does not authorize retry.

Changing warehouse, date, ERP choice or file clears validation and confirmation. An expired receipt requires validation again. An attempted UUID is remembered across reloads (no token or business payload is stored in browser storage). Even a known rejection after submission stays blocked until reconciled to avoid duplicates.

### Excel mapping

POSTYPE=1 defines one HU; POSTYPE=4 adds stock under it. HUIDENT links rows; it is a local reference, not an existing SAP HU number. Keep multiple entries separate in JSON; SAP may consolidate identical stock while retaining sourceRows reconciliation.

| Excel | CAP nested field |
|---|---|
| ROW | HU/item sourceRow; fall back to worksheet row number only when absent |
| HUIDENT, TOPHUIDENT, PARHUIDENT | HU reference, topReference, parentReference; stock links must match root |
| HUTYP, LGPLA, PMAT | HU huType, storageBin, packagingMaterial |
| MATNR, QUAN, UNIT, CAT | Stock product, quantity, unit, stockCategory |
| OWNER, OWNER_ROLE | Stock owner, ownerRole |
| ENTITELED, ENTITLED_ROLE | Stock entitledParty, entitledRole (template spelling preserved) |
| GR_DATE, GR_TIME | Stock goodsReceiptDate/goodsReceiptTime, independent of posting date |
| BATCH | Optional stock batch; not qualified for current live posting |

**HU type normalization is field-specific:** digit strings with 1-4 digits are padded to four digits (1 -> 0001). No product, owner, unit or quantity is substituted. Numeric Excel identifiers with a simple zero-format preserve that format; text identifiers preserve leading zeros. Store long identifiers/exact decimal quantities as text because Excel may already have rounded numeric values. QUAN remains a decimal string; no display rounding, unit conversion or arbitrary aggregation.

Receipt dates accept YYYYMMDD, ISO dates or real Excel date cells (including the 1904 epoch). Times accept HHMMSS, HH:mm:ss or Excel time cells. Formula/error cells, invalid dates/units/quantities, duplicate source rows, inconsistent HU references, populated unsupported/unknown columns and unqualified hierarchies are rejected. Use at most one HU plus 1000 stock rows.

The UI warehouse/date map to warehouse and postingDate. **Do Not Post Data in ERP** unchecked maps to POST_TO_ERP (live-qualified API mode); checked maps to EWM_ONLY (validation only, actual posting blocked and live unverified).

## Backend endpoints and safeguards

All /api/stock-upload/* routes require a verified user bearer token.

| Method/path | Purpose |
|---|---|
| GET /api/stock-upload/session | Verified access and limits, never credentials |
| POST /api/stock-upload/parse | Parse and locally check file |
| POST /api/stock-upload/validate | CAP local validation |
| POST /api/stock-upload/validate-sap | SAP non-mutating validation; save server-owned receipt |
| POST /api/stock-upload/upload | Authorized single-attempt actual upload |
| GET /api/stock-upload/outcome/:requestId | Reconcile same user's original UUID; never retry |

Multipart fields: warehouse, postingDate, doNotPostDataInERP ("true"/"false"), file, and **the same requestId UUID on every step**. Upload also needs confirmed="true". The backend sends {"request":{"requestId":"...","mode":"VALIDATE" or "POST", ...}} to CAP. File/confirmation are not CAP fields.

The server:
- checks actual SAP success, matching UUID/warehouse and non-persistence before issuing a receipt;
- hashes every business value/UUID with canonical object ordering, preserving array order and normalizing only mode;
- binds receipts to principal, exact CAP destination/release, hash and server expiry;
- reserves each UUID atomically in SQLite **before** dispatch, with transactional cross-process uniqueness;
- never retries writes, including after 401/token refresh, and rejects redirects;
- returns actual CAP POSTED/persistenceConfirmed/commitPending, HU/stock keys, messages and source rows;
- treats unconfirmed 2xx, network/timeouts and uncertain errors as unknown (persistenceConfirmed=null), not false;
- keeps attempts for reconciliation; later local audit failure does not rewrite confirmed SAP persistence.

SQLite supports one server host and multiple processes sharing the same protected local file. **Do not horizontally deploy replicas with separate databases.** Use a shared transactional database with equivalent unique reservations before scaling. Avoid unsupported network storage; never delete state to clear duplicates.

Example result interpretation (field illustration, not a real SAP fixture):

~~~json
{
  "success": true,
  "outcome": "POSTED",
  "persistenceConfirmed": true,
  "commitPending": false,
  "createdHandlingUnits": [{"reference":"local-ref","handlingUnit":"<SAP-assigned HU>","huGuid":"<GUID>"}]
}
~~~

401: sign in again; no automatic POST replay.
403: show actual authorization/scope error, not generic fixture error.
409: expired/changed validation or prior attempt; inspect code and reconcile duplicates.
502/network/timeout: outcome may be uncertain; block resubmission and reconcile.

Current qualification is one new SAP-numbered root HU with identical qualified stock attributes (quantities/source rows may differ). Mixed products/attributes, nested/external HUs and serial/batch posting need more qualification. SAP remains authoritative for master data, permission and posting periods. The backend API depends on unreleased SAP upload components; production approval and upgrade qualification remain required.

## Checks and browser testing

~~~sh
npm test
npm run check
npm run build
npx playwright install chromium
npm run test:e2e
~~~

The browser suite starts real React/Express processes with test-only CAP/identity mocks. The application still verifies real signed JWTs; only external OAuth/JWKS/CAP boundaries are mocked in the dedicated test server. No test sends a real SAP write. Fixtures are synthetic; never turn a historical successful upload into a reusable POST.

For approved live validation, configure ignored server environment privately, keep STOCK_UPLOAD_POSTING_ENABLED=false, and run only Parse/Validate with a fresh logical UUID. Do not post historical stock examples or infer ERP completion from EWM confirmation.
