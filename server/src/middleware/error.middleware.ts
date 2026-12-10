import type { ErrorRequestHandler } from 'express'
import { StockUploadError } from '../stock-upload/errors.js'
export const errorHandler: ErrorRequestHandler = (error: Error & { status?: number; code?: string }, _req, res, _next) => {
  if (error instanceof StockUploadError) {
    res.status(error.status).json({ error: {
      code: error.code, message: error.message, details: error.details,
      ...(error.requestId ? { requestId: error.requestId } : {}),
      outcomeUnknown: error.outcomeUnknown,
      persistenceConfirmed: error.outcomeUnknown ? null : false,
    } })
  } else if (error.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'File exceeds the server upload limit. Select a smaller file.', details: [] } })
  } else if (error.message?.startsWith('Missing required environment') || error.message?.includes('configuration') || error.message?.includes('URLs must') || error.message?.includes('STOCK_UPLOAD_URL')) {
    res.status(503).json({ error: { code: 'SERVER_CONFIGURATION_ERROR', message: 'Ask the API owner to check server configuration.', details: [] } })
  } else {
    res.status(error.status && error.status < 500 ? error.status : 500).json({ error: { code: 'REQUEST_FAILED', message: 'The request could not be processed.', details: [] } })
  }
}
