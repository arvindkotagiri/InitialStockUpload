import { Router, type Request } from 'express'
import multer from 'multer'
import { getServerConfig, getUploadPolicy } from '../stock-upload/config.js'
import { authenticate } from '../stock-upload/principal.js'
import { getAccessToken } from '../stock-upload/auth.js'
import { getStore } from '../stock-upload/store.js'
import { requestUuid, validationHash, confirmValidation, confirmPersistence, record } from '../stock-upload/contract.js'
import { parseUploadedFile } from '../stock-upload/file-parser.js'
import { transformSourceRows } from '../stock-upload/transformer.js'
import { validateStockUploadRequest } from '../stock-upload/validator.js'
import { StockUploadError } from '../stock-upload/errors.js'
import { validateUpload, validateUploadInSap, uploadInitialStock, readUploadOutcome } from '../stock-upload/sap-client.js'
import type { StockUploadRequest } from '../stock-upload/types.js'

const router = Router()
router.use(authenticate)
const upload = (request: string) => {
  // A request-local parser picks up the same configured limit as /session.
  return (req: Request, res: import('express').Response, next: import('express').NextFunction) =>
    multer({ storage: multer.memoryStorage(), limits: { fileSize: getUploadPolicy().maxUploadSizeBytes, files: 1, fields: 8, fieldSize: 1024 } }).single(request)(req, res, next)
}
function buildPayload(req: Request): StockUploadRequest {
  if (!req.file) throw new StockUploadError(400, 'FILE_REQUIRED', 'Select a CSV, XML or XLSX file.')
  const erp = req.body.doNotPostDataInERP
  if (![true, false, 'true', 'false', undefined].includes(erp)) throw new StockUploadError(400, 'INVALID_ERP_OPTION', 'The ERP checkbox must be true or false.')
  const payload = transformSourceRows(parseUploadedFile(req.file).sourceRows, {
    warehouse: String(req.body.warehouse ?? '').trim(),
    postingDate: String(req.body.postingDate ?? '').trim(),
    doNotPostDataInERP: erp === true || erp === 'true',
  })
  payload.request.requestId = requestUuid(req.body.requestId)
  validateStockUploadRequest(payload)
  return payload
}
const rowCount = (payload: StockUploadRequest) => payload.request.handlingUnits.reduce((n, hu) => n + hu.stockItems.length, 0)
router.get('/session', (req, res) => {
  const policy = getUploadPolicy()
  res.json({ canPost: req.principal!.canPost, postingEnabled: policy.postingEnabled, maxUploadSizeBytes: policy.maxUploadSizeBytes, validationMaxAgeMs: policy.validationMaxAgeMs })
})
router.post('/parse', upload('file'), (req, res) => {
  const payload = buildPayload(req)
  res.json({ success: true, outcome: 'PARSED_AND_VALIDATED_LOCALLY', handlingUnitCount: payload.request.handlingUnits.length, preparedRows: rowCount(payload), preview: payload })
})
router.post('/validate', upload('file'), async (req, res) => {
  const payload = buildPayload(req)
  const result = record(await validateUpload(payload))
  if (result.success !== true || result.persistenceConfirmed !== false || result.outcome !== 'LOCAL_CHECKS_PASSED_BACKEND_PENDING') {
    throw new StockUploadError(409, 'LOCAL_VALIDATION_UNCONFIRMED', 'CAP did not confirm local validation. No SAP posting receipt was issued.')
  }
  res.json(result)
})
router.post('/validate-sap', upload('file'), async (req, res) => {
  const payload = buildPayload(req)
  const config = getServerConfig()
  const result = confirmValidation(await validateUploadInSap(payload), payload)
  const now = Date.now()
  getStore(config.journalPath).saveReceipt({ principal: req.principal!.id, requestId: payload.request.requestId!, target: config.target, hash: validationHash(payload), validatedAt: now })
  res.json({ ...result, validationExpiresAt: now + config.validationMaxAgeMs })
})
router.post('/upload', (req, _res, next) => {
  if (!req.principal!.canPost) return next(new StockUploadError(403, 'STOCK_UPLOAD_POSTER_REQUIRED', 'StockUploadPoster access is required. Validation access alone cannot post.'))
  if (!getUploadPolicy().postingEnabled) return next(new StockUploadError(409, 'POSTING_DISABLED', 'Posting is disabled. Ask the API owner for an approved posting window.'))
  next()
}, upload('file'), async (req, res) => {
  if (req.body.confirmed !== true && req.body.confirmed !== 'true') throw new StockUploadError(400, 'EXPLICIT_CONFIRMATION_REQUIRED', 'Confirm the actual stock upload before posting.')
  const payload = buildPayload(req)
  if (payload.request.erpPostingMode !== 'POST_TO_ERP') throw new StockUploadError(403, 'ERP_MODE_NOT_QUALIFIED', 'EWM_ONLY can be validated but is not qualified for actual posting.')
  payload.request.mode = 'POST'
  validateStockUploadRequest(payload)
  const config = getServerConfig()
  const store = getStore(config.journalPath)
  const id = payload.request.requestId!
  const preparedToken = await getAccessToken() // Complete asynchronous authentication before the atomic expiry/claim check.
  store.claim({ principal: req.principal!.id, requestId: id, target: config.target, hash: validationHash(payload) }, payload, config.validationMaxAgeMs)
  let result: Record<string, unknown>
  try {
    result = confirmPersistence(await uploadInitialStock(payload, preparedToken), payload)
  } catch (e) {
    try { store.finish(id, 'ATTEMPT_RECONCILE_NO_RETRY', { outcomeUnknown: e instanceof StockUploadError ? e.outcomeUnknown : true }) } catch { /* The reserved UUID remains durable. */ }
    if (e instanceof StockUploadError) throw e
    throw new StockUploadError(502, 'WRITE_RECONCILIATION_REQUIRED', 'Outcome uncertain. Do not retry; reconcile the same UUID.', [], id, true)
  }
  // A local audit failure must never rewrite confirmed SAP persistence as false.
  try { store.finish(id, 'EWM_CONFIRMED', result) } catch { /* Read the same UUID to reconcile; keep the claim reserved. */ }
  res.json(result)
})
router.get('/outcome/:requestId', async (req, res) => {
  const id = requestUuid(req.params.requestId)
  const config = getServerConfig()
  const store = getStore(config.journalPath)
  const prior = store.lookup(id, req.principal!.id)
  if (prior.target !== config.target) throw new StockUploadError(409, 'TARGET_CHANGED', 'The upload destination changed. Ask the owner to reconcile the original destination.')
  let result: Record<string, unknown>
  try {
    result = confirmPersistence(await readUploadOutcome(id), prior.payload)
  } catch (error) {
    if (error instanceof StockUploadError) throw new StockUploadError(error.status, error.code, error.message + ' Readback did not establish the original outcome; do not retry.', error.details, id, true)
    throw new StockUploadError(502, 'RECONCILIATION_UNAVAILABLE', 'Readback is unavailable. Outcome remains unknown; do not retry.', [], id, true)
  }
  try { store.finish(id, 'EWM_CONFIRMED', result) } catch { /* Preserve confirmed remote result. */ }
  res.json(result)
})
export default router
