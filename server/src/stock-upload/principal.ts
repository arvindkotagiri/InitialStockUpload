import { createRemoteJWKSet, jwtVerify } from 'jose'
import type { RequestHandler } from 'express'
import { StockUploadError } from './errors.js'

export interface Principal { id: string; canPost: boolean }
declare global {
  namespace Express { interface Request { principal?: Principal } }
}
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>()
export const authenticate: RequestHandler = async (request, _response, next) => {
  try {
    const issuer = process.env.AUTH_ISSUER
    const audience = process.env.AUTH_AUDIENCE
    const jwks = process.env.AUTH_JWKS_URL
    const validator = process.env.AUTH_VALIDATOR_SCOPE
    const poster = process.env.AUTH_POSTER_SCOPE
    if (!issuer || !audience || !jwks || !validator || !poster || validator === poster) {
      throw new StockUploadError(503, 'AUTH_NOT_CONFIGURED', 'The API owner must configure verified user authentication.')
    }
    if (new URL(jwks).protocol !== 'https:' || new URL(issuer).protocol !== 'https:') {
      throw new StockUploadError(503, 'AUTH_NOT_CONFIGURED', 'User authentication requires HTTPS issuer and signing keys.')
    }
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!bearer) throw new StockUploadError(401, 'AUTHENTICATION_REQUIRED', 'Sign in with an authorized user access token.')
    let keys = keySets.get(jwks)
    if (!keys) { keys = createRemoteJWKSet(new URL(jwks)); keySets.set(jwks, keys) }
    const { payload } = await jwtVerify(bearer, keys, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat'] })
    const scopes = Array.isArray(payload.scope) ? payload.scope : typeof payload.scope === 'string' ? payload.scope.split(' ') : []
    if (!scopes.includes(validator)) throw new StockUploadError(403, 'STOCK_UPLOAD_VALIDATOR_REQUIRED', 'StockUploadValidator access is required.')
    request.principal = { id: issuer + '|' + payload.sub, canPost: scopes.includes(poster) }
    next()
  } catch (error) {
    next(error instanceof StockUploadError ? error : new StockUploadError(401, 'INVALID_ACCESS_TOKEN', 'Your access token is invalid or expired. Sign in again.'))
  }
}
