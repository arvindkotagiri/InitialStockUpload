import { createHash } from 'node:crypto'
import { StockUploadError } from './errors.js'
import type { StockUploadRequest } from './types.js'
export function requestUuid(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new StockUploadError(400, 'INVALID_REQUEST_ID', 'Assign one UUID before validation and retain it for this upload.')
  }
  return value.toLowerCase()
}
function canonical(value: unknown): string {
  if (value === undefined) throw new StockUploadError(400, 'NON_JSON_INPUT', 'Omit absent fields.')
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']'
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}'
}
export function validationHash(payload: StockUploadRequest): string {
  return createHash('sha256').update(canonical({ ...payload.request, mode: 'VALIDATE', requestId: requestUuid(payload.request.requestId) })).digest('hex')
}
export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export function confirmValidation(data: unknown, payload: StockUploadRequest): Record<string, unknown> {
  const b = record(data)
  if (b.success !== true || b.backendValidated !== true || b.outcome !== 'VALIDATED_NOT_POSTED' || b.persistenceConfirmed !== false || b.commitPending !== false ||
      String(b.requestId).toLowerCase() !== payload.request.requestId || b.warehouse !== payload.request.warehouse || hasErrors(b)) {
    throw new StockUploadError(409, 'SAP_VALIDATION_REQUIRED', 'SAP did not confirm validation for this exact request; validate again.')
  }
  return b
}
function hasErrors(b: Record<string, unknown>): boolean {
  return Array.isArray(b.messages) && b.messages.some(m => record(m).severity === 'error')
}
export function confirmPersistence(data: unknown, payload: StockUploadRequest): Record<string, unknown> {
  const b = record(data)
  const hus = Array.isArray(b.createdHandlingUnits) ? b.createdHandlingUnits.map(record) : []
  const stocks = Array.isArray(b.stockItems) ? b.stockItems.map(record) : []
  const guid = (v: unknown) => typeof v === 'string' && /^[a-f0-9]{32}$/i.test(v) && !/^0+$/.test(v)
  if (b.success !== true || b.outcome !== 'POSTED' || b.persistenceConfirmed !== true || b.commitPending !== false || hasErrors(b) ||
      String(b.requestId).toLowerCase() !== payload.request.requestId || b.warehouse !== payload.request.warehouse ||
      !hus.length || hus.some(h => !h.handlingUnit || !guid(h.huGuid)) || !stocks.length ||
      stocks.some(s => !guid(s.stockGuid) || !s.product || !s.unit || !s.quantity || !hus.some(h => h.handlingUnit === s.handlingUnit))) {
    throw new StockUploadError(502, 'CAP_OUTCOME_UNCONFIRMED', 'Outcome uncertain. Do not retry; reconcile the same request UUID.', [], payload.request.requestId, true)
  }
  return b
}
