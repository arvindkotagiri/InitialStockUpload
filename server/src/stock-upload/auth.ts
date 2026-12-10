import { getServerConfig } from './config.js'
import { StockUploadError } from './errors.js'
let cached: { key: string; accessToken: string; expiresAt: number } | undefined
let pending: Promise<string> | undefined
export async function getAccessToken(): Promise<string> {
  const config = getServerConfig()
  const key = config.oauthTokenUrl + '|' + config.clientId
  if (cached?.key === key && Date.now() < cached.expiresAt) return cached.accessToken
  if (pending) return pending
  pending = (async () => {
    try {
      const response = await fetch(config.oauthTokenUrl, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: 'grant_type=client_credentials',
      })
      if (!response.ok) throw new Error('OAuth rejected')
      const data = await response.json() as { access_token?: string; expires_in?: number }
      if (!data.access_token) throw new Error('OAuth token missing')
      cached = { key, accessToken: data.access_token, expiresAt: Date.now() + Math.max(0, (Number(data.expires_in) || 300) - 60) * 1000 }
      return data.access_token
    } catch {
      throw new StockUploadError(503, 'CAP_AUTH_UNAVAILABLE', 'The server could not obtain CAP access. Ask the API owner to check server credentials.')
    } finally { pending = undefined }
  })()
  return pending
}
export function clearCachedToken(): void { cached = undefined; pending = undefined }
