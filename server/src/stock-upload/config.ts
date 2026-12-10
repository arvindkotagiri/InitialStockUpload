import 'dotenv/config'

interface ServerConfig {
  oauthTokenUrl: string
  clientId: string
  clientSecret: string
  validateUploadUrl: string
  validateUploadInSapUrl: string
  stockUploadUrl: string
  maxUploadSizeBytes: number
  qualifiedPostingFixtureId: string | null
}

function requiredEnvironmentValue(name: string, fallbackNames: string[] = []): string {
  const names = [name, ...fallbackNames]
  for (const candidate of names) {
    const value = process.env[candidate]?.trim()
    if (value) return value
  }
  throw new Error(`Missing required environment variable: ${name}`)
}

export function getServerConfig(): ServerConfig {
  const maxUploadSizeMb = Number(process.env.MAX_UPLOAD_SIZE_MB ?? '1024')
  const oauthTokenUrl = requiredEnvironmentValue('OAUTH_TOKEN_URL')
  const clientId = requiredEnvironmentValue('INITIAL_STOCK_UPLOAD_CLIENT_ID')
  const clientSecret = requiredEnvironmentValue('INITIAL_STOCK_UPLOAD_CLIENT_SECRET')
  const validateUploadUrl = requiredEnvironmentValue('VALIDATE_UPLOAD_URL')
  const validateUploadInSapUrl = requiredEnvironmentValue('VALIDATE_UPLOAD_IN_SAP_URL')
  const stockUploadUrl = requiredEnvironmentValue('STOCK_UPLOAD_URL', ['INITIAL_STOCK_UPLOAD_URL'])

  if (!Number.isFinite(maxUploadSizeMb) || maxUploadSizeMb <= 0) {
    throw new Error('MAX_UPLOAD_SIZE_MB must be a positive number')
  }

  return {
    oauthTokenUrl,
    clientId,
    clientSecret,
    validateUploadUrl,
    validateUploadInSapUrl,
    stockUploadUrl,
    maxUploadSizeBytes: Math.floor(maxUploadSizeMb * 1024 * 1024),
    qualifiedPostingFixtureId: process.env.QUALIFIED_POSTING_FIXTURE_ID?.trim() || null,
  }
}
