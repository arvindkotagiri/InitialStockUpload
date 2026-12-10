import cors from 'cors'
import express from 'express'
import healthRouter from './routes/health.routes.js'
import stockUploadRouter from './routes/stock-upload.routes.js'
import { errorHandler } from './middleware/error.middleware.js'

export function createApp(): express.Application {
  const app = express()
  const allowedOrigin = process.env.CORS_ORIGIN ?? 'http://localhost:5173'

  app.use(cors({ origin: allowedOrigin }))
  app.use(express.json())
  app.use('/api/health', healthRouter)
  app.use('/api/stock-upload', stockUploadRouter)
  app.use(errorHandler)

  return app
}
