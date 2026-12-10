const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:5000'

export interface ApiValidationDetail {
  code: string
  message: string
  sourceRow?: string
  field?: string
  sapDetails?: unknown
}

export class ApiRequestError extends Error {
  readonly code: string
  readonly details: ApiValidationDetail[]

  constructor(message: string, code = 'API_REQUEST_FAILED', details: ApiValidationDetail[] = []) {
    super(message)
    this.name = 'ApiRequestError'
    this.code = code
    this.details = details
  }
}

interface ApiErrorBody {
  error?: {
    code?: string
    message?: string
    details?: unknown[]
  }
}

async function apiRequest<T>(path: string, formData: FormData): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    body: formData,
  })
  console.log("url->", `${API_BASE_URL}${path}`);
  const body = await response.json() as T | ApiErrorBody

  if (!response.ok) {
    const apiError = (body as ApiErrorBody).error
    throw new ApiRequestError(
      apiError?.message ?? `Request failed with status ${response.status}`,
      apiError?.code,
      Array.isArray(apiError?.details)
        ? apiError.details as ApiValidationDetail[]
        : [],
    )
  }

  return body as T
}

export interface ParsedStockUpload {
  success: boolean
  outcome: string
  handlingUnitCount: number
  preparedRows: number
  preview: unknown
}

export interface UploadResult {
  success: boolean
  outcome: string
  requestId: string
  persistenceConfirmed: boolean
  sapResult: unknown
}

export interface SapValidationResult {
  success: boolean
  backendValidated: boolean
  outcome: string
  persistenceConfirmed: boolean
  preparedRows: number
  sapMessages: unknown
}

export function createStockUploadFormData(
  warehouse: string,
  postingDate: string,
  doNotPostDataInERP: boolean,
  file: File,
): FormData {
  const formData = new FormData()
  formData.set('warehouse', warehouse)
  formData.set('postingDate', postingDate)
  formData.set('doNotPostDataInERP', String(doNotPostDataInERP))
  formData.set('file', file)
  return formData
}

export function parseStockUpload(formData: FormData): Promise<ParsedStockUpload> {
  return apiRequest('/api/stock-upload/parse', formData)
}

export function validateStockUpload(formData: FormData): Promise<{ outcome: string }> {
  return apiRequest('/api/stock-upload/validate', formData)
}

export function validateStockUploadInSap(formData: FormData): Promise<SapValidationResult> {
  return apiRequest('/api/stock-upload/validate-sap', formData)
}

export function uploadStock(formData: FormData, confirmed: boolean): Promise<UploadResult> {
  formData.set('confirmed', String(confirmed))
  formData.set('requestId', crypto.randomUUID())
  return apiRequest('/api/stock-upload/upload', formData)
}

export async function checkHealth(): Promise<{ status: string }> {
  const response = await fetch(`${API_BASE_URL}/api/health`)
  if (!response.ok) throw new Error('The backend health check failed')
  return response.json() as Promise<{ status: string }>
}
