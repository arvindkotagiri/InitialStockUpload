// Test-only external boundary mocks. Never used by the production entry point.
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
if (process.env.NODE_ENV !== 'test') throw Error('Browser harness is test-only')
const { privateKey, publicKey } = await generateKeyPair('RS256')
const key = { ...await exportJWK(publicKey), kid: 'browser-test', alg: 'RS256', use: 'sig' }
const directory = mkdtempSync(path.join(os.tmpdir(), 'upload-browser-'))
const base = 'https://cap.example/initial-stock'
Object.assign(process.env, {
  AUTH_ISSUER: 'https://identity.example/', AUTH_AUDIENCE: 'upload-ui', AUTH_JWKS_URL: 'https://identity.example/jwks',
  AUTH_VALIDATOR_SCOPE: 'app.StockUploadValidator', AUTH_POSTER_SCOPE: 'app.StockUploadPoster',
  OAUTH_TOKEN_URL: 'https://oauth.example/token', INITIAL_STOCK_UPLOAD_CLIENT_ID: 'test-client', INITIAL_STOCK_UPLOAD_CLIENT_SECRET: 'test-only-placeholder',
  VALIDATE_UPLOAD_URL: base + '/validateUpload', VALIDATE_UPLOAD_IN_SAP_URL: base + '/validateUploadInSAP', STOCK_UPLOAD_URL: base + '/uploadInitialStock',
  STOCK_UPLOAD_POSTING_ENABLED: 'true', STOCK_UPLOAD_JOURNAL_PATH: path.join(directory, 'initial.sqlite'), SAP_VALIDATION_MAX_AGE_SECONDS: '600', MAX_UPLOAD_SIZE_MB: '10', CORS_ORIGIN: 'http://127.0.0.1:5186',
})
let scenario = 'success', writeCount = 0
let requests: { path: string; requestId?: string; mode?: string; count?: number }[] = []
function posted(id: string) {
  return { success: true, outcome: 'POSTED', persistenceConfirmed: true, commitPending: false, requestId: id, warehouse: '0001',
    createdHandlingUnits: [{ reference: '1', handlingUnit: 'DEMO-HU-001', huGuid: 'a'.repeat(32) }],
    stockItems: [{ handlingUnit: 'DEMO-HU-001', stockGuid: 'b'.repeat(32), product: 'DEMO', quantity: '0.25', unit: 'LB', storageBin: 'BIN-A' }], messages: [] }
}
globalThis.fetch = async (input, options) => {
  const url = String(input)
  if (url === 'https://identity.example/jwks') return new Response(JSON.stringify({ keys: [key] }), { headers: { 'Content-Type': 'application/json' } })
  if (url === 'https://oauth.example/token') return new Response(JSON.stringify({ access_token: 'mock-outbound-token', expires_in: 3600 }))
  if (!url.startsWith(base + '/')) throw Error('No live network allowed by browser harness')
  const payload = options?.body ? JSON.parse(String(options.body)).request : null
  requests.push({ path: new URL(url).pathname, requestId: payload?.requestId, mode: payload?.mode, count: payload?.handlingUnits?.[0]?.stockItems.length })
  if (url.endsWith('/validateUpload')) return new Response(JSON.stringify({ success: true, persistenceConfirmed: false, outcome: 'LOCAL_CHECKS_PASSED_BACKEND_PENDING' }))
  if (url.endsWith('/validateUploadInSAP')) return new Response(JSON.stringify({ success: true, backendValidated: true, persistenceConfirmed: false, commitPending: false, outcome: 'VALIDATED_NOT_POSTED', requestId: payload.requestId, warehouse: payload.warehouse, preparedRows: 3, messages: [] }))
  if (url.includes('/readUploadOutcome')) {
    const id = /requestId=([^)]+)/.exec(url)?.[1] ?? ''
    return new Response(JSON.stringify(posted(id)))
  }
  if (!url.endsWith('/uploadInitialStock')) throw Error('Unknown mock endpoint')
  writeCount++
  if (scenario === 'network') throw new TypeError('Mock network disconnection')
  if (scenario === '502') return new Response(JSON.stringify({ error: { code: 'DO_NOT_RETRY', message: 'Mock uncertain outcome' } }), { status: 502 })
  return new Response(JSON.stringify(posted(payload.requestId)))
}
const { createApp } = await import('../src/app.js')
const app = createApp()
app.get('/__test/token', async (req, res) => {
  const scope = ['app.StockUploadValidator', ...(req.query.role === 'poster' ? ['app.StockUploadPoster'] : [])]
  const token = await new SignJWT({ scope }).setProtectedHeader({ alg: 'RS256', kid: 'browser-test' }).setIssuer('https://identity.example/').setAudience('upload-ui').setSubject('browser-user').setIssuedAt().setExpirationTime('5m').sign(privateKey)
  res.json({ token })
})
app.post('/__test/reset', (req, res) => {
  scenario = req.body.scenario ?? 'success'; writeCount = 0; requests = []
  process.env.STOCK_UPLOAD_JOURNAL_PATH = path.join(directory, crypto.randomUUID() + '.sqlite')
  process.env.STOCK_UPLOAD_POSTING_ENABLED = req.body.closed ? 'false' : 'true'
  process.env.SAP_VALIDATION_MAX_AGE_SECONDS = req.body.expire ? '1' : '600'
  res.json({ mockOnly: true })
})
app.get('/__test/state', (_req, res) => res.json({ mockOnly: true, writeCount, requests }))
app.get('/__test/workbook', (_req, res) => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['POSTYPE','HUIDENT','TOPHUIDENT','HUTYP','LGPLA','PMAT','MATNR','QUAN','UNIT','CAT','OWNER','OWNER_ROLE','ENTITELED','ENTITLED_ROLE','ROW'],
    [1,1,1,1,'BIN-A','BOX','','','','','','','','',1],
    [4,1,1,'','','','DEMO','0.10','LB','F2','DEMO_OWNER','BP','DEMO_OWNER','BP',2],
    [4,1,1,'','','','DEMO','0.15','LB','F2','DEMO_OWNER','BP','DEMO_OWNER','BP',3],
  ])
  ws['D2']!.z = '0000'
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Synthetic')
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }))
})
app.listen(5187, '127.0.0.1', () => console.log('Mock-only browser backend ready'))
