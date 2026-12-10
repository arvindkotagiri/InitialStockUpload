import type { ValidationDetail } from './types.js'

export class StockUploadError extends Error {
  readonly status: number
  readonly code: string
  readonly details: ValidationDetail[]

  constructor(status: number, code: string, message: string, details: ValidationDetail[] = []) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}
