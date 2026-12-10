# Initial Stock Upload

React/TypeScript frontend and Express/TypeScript SAP integration foundation.

## Prerequisites

- Node.js 20 or later
- npm

## Setup

```bash
npm install
npm install --prefix client
npm install --prefix server
```

Configure server-side environment variables in `.env` at the project root or `server/.env`:

- `OAUTH_TOKEN_URL`
- `INITIAL_STOCK_UPLOAD_CLIENT_ID`
- `INITIAL_STOCK_UPLOAD_CLIENT_SECRET`
- `STOCK_UPLOAD_URL`
- `MAX_UPLOAD_SIZE_MB` (default: 1024)
- `QUALIFIED_POSTING_FIXTURE_ID` (required to enable a qualified fixture)

The existing `INITIAL_STOCK_UPLOAD_URL` name is accepted as a compatibility fallback for `STOCK_UPLOAD_URL`, but `STOCK_UPLOAD_URL` is preferred.

## Run both applications

```bash
npm run dev
```

- Frontend: http://localhost:5173
- Backend health endpoint: http://localhost:5000/api/health

## Individual commands

```bash
npm run dev --prefix client
npm run dev --prefix server
```

## Build

```bash
npm run build
```

The frontend build is written to `client/dist`. The backend build is written to `server/dist`.

## Backend workflow

- `POST /api/stock-upload/parse` parses and locally validates a CSV, XML, or XLSX file.
- `POST /api/stock-upload/validate` performs local checks and calls SAP `validateUpload`.
- `POST /api/stock-upload/validate-sap` calls SAP `validateUploadInSAP` without creating stock.
- `POST /api/stock-upload/upload` is write-protected and disabled unless separately enabled for a qualified fixture.

SAP credentials remain server-side. All validation and posting calls require `OAUTH_TOKEN_URL`, client credentials, and `STOCK_UPLOAD_URL` (or the compatibility URL variable).

## Scope

Actual SAP posting is disabled until `QUALIFIED_POSTING_FIXTURE_ID` is configured for an approved, qualified fixture. The parser and validation pipeline does not create or post stock. Posting also requires a successful recent SAP validation and explicit user confirmation.
