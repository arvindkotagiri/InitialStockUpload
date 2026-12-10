const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:5000'
let accessToken = ''
// Integrate your platform's authenticated user session here. Never put an OAuth client secret in the browser.
export function setAccessToken(token: string): void { accessToken = token }
export interface ApiValidationDetail { code: string; message: string; sourceRow?: string; field?: string }
export class ApiRequestError extends Error {
  readonly code: string
  readonly details: ApiValidationDetail[]
  readonly outcomeUnknown: boolean
  readonly requestId?: string
  constructor(message: string, code = 'API_REQUEST_FAILED', details: ApiValidationDetail[] = [], outcomeUnknown = false, requestId?: string) {
    super(message); this.name = 'ApiRequestError'
    this.code = code; this.details = details; this.outcomeUnknown = outcomeUnknown; this.requestId = requestId
  }
}
async function apiRequest<T>(path: string, formData?: FormData, write = false): Promise<T> {
  try {
    const response = await fetch(API_BASE_URL + path, {
      method: formData ? 'POST' : 'GET', redirect: 'error',
      headers: { Authorization: 'Bearer ' + accessToken },
      ...(formData ? { body: formData } : {}),
      signal: AbortSignal.timeout(write ? 150000 : 90000),
    })
    let body: unknown
    try { body = await response.json() } catch { throw new ApiRequestError('The server response could not be read. Do not retry a stock upload.', 'INVALID_RESPONSE', [], write) }
    if (!response.ok) {
      const e = (body as { error?: { code?: string; message?: string; details?: ApiValidationDetail[]; outcomeUnknown?: boolean; requestId?: string } }).error
      throw new ApiRequestError(e?.message ?? 'Request failed (' + response.status + ')', e?.code, e?.details ?? [], e?.outcomeUnknown === true || (write && response.status >= 500), e?.requestId)
    }
    return body as T
  } catch (e) {
    if (e instanceof ApiRequestError) throw e
    throw new ApiRequestError(write ? 'Outcome uncertain. Do not retry. Read the same request UUID and ask the API owner to reconcile.' : 'The server could not be reached. No stock write was requested.', write ? 'WRITE_RECONCILIATION_REQUIRED' : 'NETWORK_ERROR', [], write)
  }
}
export interface SessionPolicy { canPost: boolean; postingEnabled: boolean; maxUploadSizeBytes: number; validationMaxAgeMs: number }
export interface ParsedStockUpload { success: boolean; outcome: string; handlingUnitCount: number; preparedRows: number; preview: unknown }
export interface UploadResult {
  success: boolean; outcome: string; requestId: string; persistenceConfirmed: boolean; commitPending: boolean
  createdHandlingUnits: { reference: string; handlingUnit: string; huGuid: string }[]
  stockItems: { product: string; quantity: string; unit: string; storageBin: string }[]
  sourceRows?: unknown[]
  messages?: { severity: string; code: string; message: string; row?: number }[]
}
export interface SapValidationResult {
  success: boolean; backendValidated: boolean; outcome: string; persistenceConfirmed: boolean
  preparedRows: number; requestId: string; validationExpiresAt: number
  messages?: { severity: string; code: string; message: string; row?: number }[]
}
export function createStockUploadFormData(warehouse: string, postingDate: string, doNotPostDataInERP: boolean, file: File, requestId: string): FormData {
  const form = new FormData()
  form.set('warehouse', warehouse); form.set('postingDate', postingDate); form.set('doNotPostDataInERP', String(doNotPostDataInERP))
  form.set('file', file); form.set('requestId', requestId)
  return form
}
export const getSessionPolicy = () => apiRequest<SessionPolicy>('/api/stock-upload/session')
export const parseStockUpload = (form: FormData) => apiRequest<ParsedStockUpload>('/api/stock-upload/parse', form)
export const validateStockUpload = (form: FormData) => apiRequest<{ outcome: string }>('/api/stock-upload/validate', form)
export const validateStockUploadInSap = (form: FormData) => apiRequest<SapValidationResult>('/api/stock-upload/validate-sap', form)
export function uploadStock(form: FormData, confirmed: boolean): Promise<UploadResult> {
  form.set('confirmed', String(confirmed)) // UUID is retained from validation, never generated here.
  return apiRequest('/api/stock-upload/upload', form, true)
}
export const readOutcome = (id: string) => apiRequest<UploadResult>('/api/stock-upload/outcome/' + encodeURIComponent(id))
export async function checkHealth(): Promise<{ status: string }> {
  const response = await fetch(API_BASE_URL + '/api/health')
  if (!response.ok) throw new Error('Backend health check failed')
  return response.json()
}
