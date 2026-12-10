import type { ValidationDetail } from './types.js'
export class StockUploadError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ValidationDetail[] = [],
    readonly requestId?: string,
    readonly outcomeUnknown = false,
  ) { super(message); this.name = 'StockUploadError' }
}
