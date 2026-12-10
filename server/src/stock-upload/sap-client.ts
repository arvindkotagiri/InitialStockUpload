import { getAccessToken, clearCachedToken } from './auth.js'
import { getServerConfig } from './config.js'
import { StockUploadError } from './errors.js'
import { record } from './contract.js'
import type { StockUploadRequest, ValidationDetail } from './types.js'
const prewrite = new Set(['STOCK_UPLOAD_POSTER_REQUIRED', 'POSTING_NOT_APPROVED', 'EXPLICIT_POST_REQUIRED', 'INVALID_POSTING_REQUEST', 'ERP_MODE_NOT_QUALIFIED', 'WAREHOUSE_NOT_QUALIFIED', 'HU_PROFILE_NOT_QUALIFIED', 'STOCK_PROFILE_NOT_QUALIFIED', 'POSTING_SCOPE_NOT_SUPPORTED', 'BACKEND_PREFLIGHT_NOT_CONFIRMED'])
async function sapRequest(endpoint: string, payload?: StockUploadRequest, isWrite = false, preparedToken?: string): Promise<unknown> {
  // Acquire/renew before dispatch. Never replay any write, including after 401.
  const token = preparedToken ?? await getAccessToken()
  try {
    const response = await fetch(endpoint, {
      method: payload ? 'POST' : 'GET', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json;IEEE754Compatible=true', ...(payload ? { 'Content-Type': 'application/json' } : {}) },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      signal: AbortSignal.timeout(isWrite ? 120000 : 60000),
    })
    const text = await response.text()
    let data: unknown
    try { data = JSON.parse(text) } catch { data = {} }
    if (!response.ok) {
      if (response.status === 401) clearCachedToken() // Next independently authorized operation obtains a new token; no retry here.
      const raw = record(record(data).error ?? data)
      const code = typeof raw.code === 'string' ? raw.code.slice(0, 100) : 'CAP_RESPONSE_ERROR'
      const details: ValidationDetail[] = Array.isArray(raw.details) ? raw.details.slice(0, 100).map(d => {
        const item = record(d)
        return { code: String(item.code ?? 'CAP_ERROR').slice(0, 100), message: String(item.message ?? 'CAP request rejected').slice(0, 2000) }
      }) : []
      const unknown = isWrite && (response.status >= 500 || details.some(d => d.code === 'DO_NOT_RETRY') || (!prewrite.has(code) && ![401, 403].includes(response.status)))
      throw new StockUploadError(response.status, code,
        typeof raw.message === 'string' ? raw.message.slice(0, 2000) : 'CAP rejected the request. Check access or validation.',
        details, payload?.request.requestId, unknown)
    }
    return data
  } catch (e) {
    if (e instanceof StockUploadError) throw e
    throw new StockUploadError(502, isWrite ? 'WRITE_RECONCILIATION_REQUIRED' : 'CAP_NETWORK_ERROR',
      isWrite ? 'Outcome uncertain. Do not retry. Read this request UUID and reconcile in SAP.' : 'CAP validation could not be reached. No stock write was sent.',
      [], payload?.request.requestId, isWrite)
  }
}
export function validateUpload(payload: StockUploadRequest): Promise<unknown> { return sapRequest(getServerConfig().validateUploadUrl, payload) }
export function validateUploadInSap(payload: StockUploadRequest): Promise<unknown> { return sapRequest(getServerConfig().validateUploadInSapUrl, payload) }
export function uploadInitialStock(payload: StockUploadRequest, preparedToken: string): Promise<unknown> { return sapRequest(getServerConfig().stockUploadUrl, payload, true, preparedToken) }
export function readUploadOutcome(requestId: string): Promise<unknown> {
  return sapRequest(getServerConfig().outcomeUrl + '(requestId=' + requestId + ')')
}
