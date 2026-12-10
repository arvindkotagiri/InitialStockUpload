import type { NextFunction, Request, Response } from 'express'
import { StockUploadError } from '../stock-upload/errors.js'

interface HttpError extends Error {
  status?: number
}

export function errorHandler(
  error: HttpError,
  _request: Request,
  response: Response,
  _next: NextFunction,
): void {
  if (error instanceof StockUploadError) {
    response.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
      },
    })
    return
  }

  if (error.message?.includes('Missing required environment variable')) {
    response.status(500).json({
      error: {
        code: 'SERVER_CONFIGURATION_ERROR',
        message: error.message,
        details: [],
      },
    })
    return
  }

  if (error.message?.includes('File too large')) {
    response.status(413).json({
      error: {
        code: 'FILE_TOO_LARGE',
        message: 'The uploaded file exceeds the configured upload limit.',
        details: [],
      },
    })
    return
  }

  const status = error.status ?? 500
  response.status(status).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: status >= 500 ? 'Internal server error' : error.message,
      details: [],
    },
  })
}
