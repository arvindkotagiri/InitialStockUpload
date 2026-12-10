import { getServerConfig } from './config.js'

interface CachedToken {
  accessToken: string
  expiresAt: number
}

let cachedToken: CachedToken | null = null

export async function getAccessToken(forceRenew = false): Promise<string> {
  if (!forceRenew && cachedToken && Date.now() < cachedToken.expiresAt) {
    return cachedToken.accessToken
  }

  const config = getServerConfig()
  const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`, 'utf8').toString('base64')
  const response = await fetch(config.oauthTokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  })

  if (!response.ok) {
    throw new Error(`OAuth token request failed with status ${response.status}`)
  }

  const body = await response.json() as { access_token?: string; expires_in?: number }
  if (!body.access_token) throw new Error('OAuth token response did not contain an access token')

  const expiresInSeconds = Number.isFinite(body.expires_in) ? Number(body.expires_in) : 300
  cachedToken = {
    accessToken: body.access_token,
    expiresAt: Date.now() + Math.max(0, expiresInSeconds - 60) * 1000,
  }

  return cachedToken.accessToken
}

export function clearCachedToken(): void {
  cachedToken = null
}
