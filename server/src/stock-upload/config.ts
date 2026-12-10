import 'dotenv/config'

function required(name: string, aliases: string[] = []): string {
  for (const key of [name, ...aliases]) {
    const value = process.env[key]?.trim()
    if (value) return value
  }
  throw new Error('Missing required environment variable: ' + name)
}
function positive(name: string, fallback: number, max: number): number {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isFinite(value) || value <= 0 || value > max) throw new Error('Invalid configuration: ' + name)
  return value
}
export function getUploadPolicy() {
  return {
    postingEnabled: process.env.STOCK_UPLOAD_POSTING_ENABLED === 'true',
    maxUploadSizeBytes: Math.floor(positive('MAX_UPLOAD_SIZE_MB', 10, 100) * 1024 * 1024),
    validationMaxAgeMs: positive('SAP_VALIDATION_MAX_AGE_SECONDS', 600, 3600) * 1000,
    journalPath: process.env.STOCK_UPLOAD_JOURNAL_PATH || '.data/stock-upload.sqlite',
  }
}
export function getServerConfig() {
  const stockUploadUrl = required('STOCK_UPLOAD_URL', ['INITIAL_STOCK_UPLOAD_URL'])
  const urls = {
    oauthTokenUrl: required('OAUTH_TOKEN_URL'),
    validateUploadUrl: required('VALIDATE_UPLOAD_URL'),
    validateUploadInSapUrl: required('VALIDATE_UPLOAD_IN_SAP_URL'),
    stockUploadUrl,
  }
  // Do not send OAuth credentials/tokens to an arbitrary redirect or cross-host endpoint.
  for (const value of Object.values(urls)) {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
      throw new Error('API and OAuth URLs must use HTTPS without embedded credentials or query parameters')
    }
  }
  const root = new URL(stockUploadUrl)
  if (!root.pathname.endsWith('/uploadInitialStock')) throw new Error('STOCK_UPLOAD_URL must end with /uploadInitialStock')
  const base = root.href.slice(0, -'/uploadInitialStock'.length)
  if (urls.validateUploadUrl !== base + '/validateUpload' || urls.validateUploadInSapUrl !== base + '/validateUploadInSAP') {
    throw new Error('Validation and posting URLs must use the same CAP service')
  }
  return {
    ...urls,
    clientId: required('INITIAL_STOCK_UPLOAD_CLIENT_ID'),
    clientSecret: required('INITIAL_STOCK_UPLOAD_CLIENT_SECRET'),
    target: base + '|CAP@1.0.3',
    outcomeUrl: base + '/readUploadOutcome',
    ...getUploadPolicy(),
  }
}
