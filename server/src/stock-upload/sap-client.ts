import { getAccessToken, clearCachedToken } from './auth.js'
import { getServerConfig } from './config.js'
import { StockUploadError } from './errors.js'
import type { StockUploadRequest } from './types.js'

async function sapRequest(endpointUrl: string, payload: StockUploadRequest, isWrite: boolean): Promise<unknown> {
  let token = await getAccessToken()

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), isWrite ? 120_000 : 60_000)

    try {
      const response = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json;IEEE754Compatible=true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })

      const text = await response.text()
      let body: unknown = {}
      try {
        body = text ? JSON.parse(text) : {}
      } catch {
        body = { message: text }
      }

      if (response.status === 401 && attempt === 0) {
        clearCachedToken()
        token = await getAccessToken(true)
        continue
      }

      if (response.status === 502 && isWrite) {
        throw new StockUploadError(502, 'WRITE_RECONCILIATION_REQUIRED', 'The write request returned 502. Stop and reconcile the result with the SAP API owner; the stock may have been processed.', [{ code: 'WRITE_RECONCILIATION_REQUIRED', message: 'Timeout or 502 means reconciliation is required.', sapDetails: body }])
      }

      if (response.status === 401) {
        throw new StockUploadError(401, 'SAP_AUTH_FAILED', 'SAP authentication failed. Authorized access is required.', [{ code: 'SAP_AUTH_FAILED', message: 'OAuth authentication or SAP authorization failed.', sapDetails: body }])
      }
      if (response.status === 403) {
        throw new StockUploadError(403, 'SAP_ACCESS_DENIED', 'Authorized SAP access is required.', [{ code: 'SAP_ACCESS_DENIED', message: 'The SAP service denied access.', sapDetails: body }])
      }
      if (response.status === 409) {
        throw new StockUploadError(409, 'SAP_CONFLICT', 'SAP reported a duplicate or unresolved request.', [{ code: 'SAP_CONFLICT', message: 'A duplicate or unresolved SAP request was detected.', sapDetails: body }])
      }
      if (!response.ok) {
        throw new StockUploadError(response.status, 'SAP_VALIDATION_FAILED', 'SAP rejected or could not process the request.', [{ code: 'SAP_RESPONSE_ERROR', message: 'The SAP service returned an error.', sapDetails: body }])
      }

      return body
    } catch (error) {
      if (error instanceof StockUploadError) throw error
      if (error instanceof Error && error.name === 'AbortError') {
        if (isWrite) {
          throw new StockUploadError(504, 'WRITE_RECONCILIATION_REQUIRED', 'The write request timed out. Stop and reconcile the result with the SAP API owner; timeout does not mean the stock was not processed.', [{ code: 'WRITE_RECONCILIATION_REQUIRED', message: 'A write timeout requires reconciliation.', }])
        }
        throw new StockUploadError(504, 'SAP_VALIDATION_TIMEOUT', 'The SAP validation request timed out.')
      }
      throw new StockUploadError(502, 'SAP_NETWORK_ERROR', 'The SAP service could not be reached.')
    } finally {
      clearTimeout(timeout)
    }
  }

  throw new StockUploadError(401, 'SAP_AUTH_FAILED', 'SAP authentication failed after token renewal.')
}

export function validateUpload(payload: StockUploadRequest): Promise<unknown> {
  return sapRequest(getServerConfig().validateUploadUrl, payload, false)
}

export function validateUploadInSap(payload: StockUploadRequest): Promise<unknown> {
  return sapRequest(getServerConfig().validateUploadInSapUrl, payload, false)
}

export function uploadInitialStock(payload: StockUploadRequest): Promise<unknown> {
  return sapRequest(getServerConfig().stockUploadUrl, payload, true)
}
