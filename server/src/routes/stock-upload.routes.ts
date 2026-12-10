import crypto from 'node:crypto'
import { Router, type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { getServerConfig } from '../stock-upload/config.js'
import { parseUploadedFile } from '../stock-upload/file-parser.js'
import { transformSourceRows } from '../stock-upload/transformer.js'
import { validateStockUploadRequest } from '../stock-upload/validator.js'
import { StockUploadError } from '../stock-upload/errors.js'
import { validateUpload, validateUploadInSap, uploadInitialStock } from '../stock-upload/sap-client.js'
import type { StockUploadFormInput, StockUploadRequest } from '../stock-upload/types.js'

const router = Router()
const maxUploadSizeMb = Number(process.env.MAX_UPLOAD_SIZE_MB ?? '1024')
const maxUploadSizeBytes = Number.isFinite(maxUploadSizeMb) && maxUploadSizeMb > 0
  ? Math.floor(maxUploadSizeMb * 1024 * 1024)
  : 1024 * 1024 * 1024
const validatedPayloadHashes = new Map<string, number>()

function payloadHash(payload: StockUploadRequest): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxUploadSizeBytes },
})

function formInput(request: Request): StockUploadFormInput {
  const warehouse = String(request.body.warehouse ?? '').trim()
  const postingDate = String(request.body.postingDate ?? '').trim()
  const rawErp = request.body.doNotPostDataInERP
  const doNotPostDataInERP = rawErp === true || rawErp === 'true' || rawErp === 'on'

  if (!/^\d+$/.test(warehouse)) {
    throw new StockUploadError(400, 'INVALID_WAREHOUSE', 'Warehouse must contain numeric characters only.', [{ code: 'INVALID_WAREHOUSE', message: 'Warehouse must contain numeric characters only.', field: 'warehouse' }])
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(postingDate)) {
    throw new StockUploadError(400, 'INVALID_POSTING_DATE', 'Posting date must use YYYY-MM-DD.', [{ code: 'INVALID_POSTING_DATE', message: 'Posting date must use YYYY-MM-DD.', field: 'postingDate' }])
  }

  return { warehouse, postingDate, doNotPostDataInERP }
}

function buildPayload(request: Request): StockUploadRequest {
  if (!request.file) {
    throw new StockUploadError(400, 'FILE_REQUIRED', 'A CSV, XML, or XLSX file is required.')
  }
  const parsed = parseUploadedFile(request.file)
  const payload = transformSourceRows(parsed.sourceRows, formInput(request))
  validateStockUploadRequest(payload)
  return payload
}

function countPreparedRows(payload: StockUploadRequest): number {
  return payload.request.handlingUnits.reduce((total, handlingUnit) => total + handlingUnit.stockItems.length, 0)
}

function asyncRoute(handler: (request: Request, response: Response) => Promise<void>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    Promise.resolve(handler(request, response)).catch(next)
  }
}

router.post('/parse', upload.single('file'), asyncRoute(async (request, response) => {
  const payload = buildPayload(request)
  const preparedRows = countPreparedRows(payload)
  response.status(200).json({
    success: true,
    outcome: 'PARSED_AND_VALIDATED_LOCALLY',
    handlingUnitCount: payload.request.handlingUnits.length,
    preparedRows,
    preview: payload,
  })
}))

router.post('/validate', upload.single('file'), asyncRoute(async (request, response) => {
  const payload = buildPayload(request)
  await validateUpload(payload)
  response.status(200).json({ outcome: 'LOCAL_CHECKS_PASSED_BACKEND_PENDING' })
}))

router.post('/validate-sap', upload.single('file'), asyncRoute(async (request, response) => {
  const payload = buildPayload(request)
  const sapResult = await validateUploadInSap(payload)
  const record = sapResult && typeof sapResult === 'object' ? sapResult as Record<string, unknown> : {}
  if (record.success === false) {
    throw new StockUploadError(400, 'SAP_VALIDATION_FAILED', 'SAP did not validate the stock upload.', [{ code: 'SAP_VALIDATION_FAILED', message: 'SAP validation failed.', sapDetails: sapResult }])
  }

  const hash = payloadHash(payload)
  const expiresAt = validatedPayloadHashes.get(hash)
  if (!expiresAt || expiresAt < Date.now()) {
    validatedPayloadHashes.set(hash, Date.now() + 10 * 60 * 1000)
  }

  response.status(200).json({
    success: true,
    backendValidated: true,
    outcome: 'VALIDATED_NOT_POSTED',
    persistenceConfirmed: false,
    preparedRows: countPreparedRows(payload),
    sapMessages: record.messages ?? record.message ?? sapResult,
  })
}))

router.post('/upload', upload.single('file'), asyncRoute(async (request, response) => {
  const serverConfig = getServerConfig()
  const confirmed = String(request.body.confirmed ?? '') === 'true'
  const requestId = String(request.body.requestId ?? '')
  if (!confirmed) {
    throw new StockUploadError(400, 'EXPLICIT_CONFIRMATION_REQUIRED', 'Explicit user confirmation is required before actual posting.')
  }
  if (!serverConfig.qualifiedPostingFixtureId) {
    throw new StockUploadError(403, 'UNAPPROVED_POSTING_FIXTURE', 'This posting fixture is not approved or qualified.')
  }
  if (!crypto.randomUUID || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new StockUploadError(400, 'INVALID_REQUEST_ID', 'A fresh UUID requestId is required for actual posting.')
  }

  const payload = buildPayload(request)
  const hash = payloadHash(payload)
  const expiresAt = validatedPayloadHashes.get(hash)
  if (!expiresAt || expiresAt < Date.now()) {
    throw new StockUploadError(403, 'SAP_VALIDATION_REQUIRED', 'Upload requires a successful, recent SAP validation of the same file payload.')
  }
  payload.request.mode = 'POST'
  validateStockUploadRequest(payload)
  const result = await uploadInitialStock(payload)

  response.status(200).json({
    success: true,
    outcome: 'POST_REQUEST_ACCEPTED',
    requestId,
    persistenceConfirmed: false,
    sapResult: result,
  })
}))

export default router
