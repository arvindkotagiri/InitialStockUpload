import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import supertest from 'supertest'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { mkdtempSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../app.js'
import { clearCachedToken } from './auth.js'
import { SubmissionStore } from './store.js'
import { validationHash } from './contract.js'
import { transformSourceRows } from './transformer.js'
const base = 'https://cap.example/initial-stock'
const uuid = '84272704-ae26-4dce-9974-ddca7331de44'
const csv = 'POSTYPE,HUIDENT,TOPHUIDENT,HUTYP,LGPLA,PMAT,MATNR,QUAN,UNIT,CAT,OWNER,OWNER_ROLE,ENTITELED,ENTITLED_ROLE,ROW\n1,ref,ref,1,BIN-A,BOX,,,,,,,,,1\n4,ref,,,,,DEMO,0.10,LB,F2,DEMO_OWNER,BP,DEMO_OWNER,BP,2\n4,ref,,,,,DEMO,0.15,LB,F2,DEMO_OWNER,BP,DEMO_OWNER,BP,3'
let privateKey: CryptoKey, publicJwk: object, validator: string, poster: string
let validationPatch: object | undefined
let writeResponse: unknown, writeStatus: number, writeError: Error | undefined, writes: number, sapCalls: number, lastPayload: any
const app = createApp()
const directory = mkdtempSync(path.join(os.tmpdir(), 'stock-integration-'))
function success(request: any) {
  return { success: true, outcome: 'POSTED', backendValidated: true, persistenceConfirmed: true, commitPending: false, requestId: request.requestId, warehouse: request.warehouse,
    createdHandlingUnits: [{ reference: 'ref', handlingUnit: 'DEMO-HU', huGuid: 'a'.repeat(32) }],
    stockItems: [{ handlingUnit: 'DEMO-HU', stockGuid: 'b'.repeat(32), product: 'DEMO', quantity: '0.25', unit: 'LB', storageBin: 'BIN-A' }],
    sourceRows: [{ sourceRow: '2' }, { sourceRow: '3' }], messages: [] }
}
async function token(scopes: string[], options: { expired?: boolean; audience?: string } = {}) {
  return new SignJWT({ scope: scopes }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer('https://identity.example/').setAudience(options.audience ?? 'upload-ui')
    .setSubject('test-user').setIssuedAt().setExpirationTime(options.expired ? '0s' : '5m').sign(privateKey)
}
function post(route: string, auth = poster, id = uuid, content = csv) {
  return supertest(app).post('/api/stock-upload/' + route).set('Authorization', 'Bearer ' + auth)
    .field('warehouse', '0001').field('postingDate', '2026-01-15').field('doNotPostDataInERP', 'false')
    .field('requestId', id).attach('file', Buffer.from(content), 'sample.csv')
}
async function validate(id = uuid, auth = poster, content = csv) { return post('validate-sap', auth, id, content) }
beforeAll(async () => {
  const keys = await generateKeyPair('RS256'); privateKey = keys.privateKey
  publicJwk = { ...await exportJWK(keys.publicKey), kid: 'test', alg: 'RS256', use: 'sig' }
  validator = await token(['app.StockUploadValidator'])
  poster = await token(['app.StockUploadValidator', 'app.StockUploadPoster'])
})
beforeEach(() => {
  vi.stubEnv('AUTH_ISSUER', 'https://identity.example/'); vi.stubEnv('AUTH_AUDIENCE', 'upload-ui'); vi.stubEnv('AUTH_JWKS_URL', 'https://identity.example/jwks')
  vi.stubEnv('AUTH_VALIDATOR_SCOPE', 'app.StockUploadValidator'); vi.stubEnv('AUTH_POSTER_SCOPE', 'app.StockUploadPoster')
  vi.stubEnv('OAUTH_TOKEN_URL', 'https://oauth.example/token'); vi.stubEnv('INITIAL_STOCK_UPLOAD_CLIENT_ID', 'test-client'); vi.stubEnv('INITIAL_STOCK_UPLOAD_CLIENT_SECRET', 'test-only-placeholder')
  vi.stubEnv('VALIDATE_UPLOAD_URL', base + '/validateUpload'); vi.stubEnv('VALIDATE_UPLOAD_IN_SAP_URL', base + '/validateUploadInSAP'); vi.stubEnv('STOCK_UPLOAD_URL', base + '/uploadInitialStock')
  vi.stubEnv('STOCK_UPLOAD_POSTING_ENABLED', 'true'); vi.stubEnv('STOCK_UPLOAD_JOURNAL_PATH', path.join(directory, crypto.randomUUID() + '.sqlite'))
  vi.stubEnv('MAX_UPLOAD_SIZE_MB', '10'); vi.stubEnv('SAP_VALIDATION_MAX_AGE_SECONDS', '600')
  clearCachedToken(); validationPatch = undefined; writes = 0; sapCalls = 0; writeResponse = undefined; writeError = undefined; writeStatus = 200; lastPayload = undefined
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, options?: RequestInit) => {
    const address = String(url)
    if (address === 'https://identity.example/jwks') return new Response(JSON.stringify({ keys: [publicJwk] }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    if (address === 'https://oauth.example/token') return new Response(JSON.stringify({ access_token: 'mock-server-token', expires_in: 3600 }))
    if (!address.startsWith(base + '/')) throw Error('No external network permitted in this test')
    const request = options?.body ? JSON.parse(String(options.body)).request : null
    if (request) lastPayload = request
    if (address.endsWith('/validateUpload')) return new Response(JSON.stringify({ success: true, persistenceConfirmed: false, outcome: 'LOCAL_CHECKS_PASSED_BACKEND_PENDING' }))
    if (address.endsWith('/validateUploadInSAP')) {
      sapCalls++
      return new Response(JSON.stringify({ success: true, backendValidated: true, outcome: 'VALIDATED_NOT_POSTED', persistenceConfirmed: false, commitPending: false, requestId: request.requestId, warehouse: request.warehouse, preparedRows: 3, messages: [], ...validationPatch }))
    }
    if (address.includes('readUploadOutcome')) return new Response(JSON.stringify(success({ requestId: uuid, warehouse: '0001' })))
    writes++
    if (writeError) throw writeError
    return new Response(JSON.stringify(writeResponse ?? success(request)), { status: writeStatus })
  }))
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
describe('authenticated multipart to CAP integration (all CAP calls mocked)', () => {
  it('requires caller authentication before parsing', async () => {
    expect((await supertest(app).post('/api/stock-upload/upload')).status).toBe(401); expect(writes).toBe(0)
  })
  it('rejects forged, expired and wrong-audience tokens', async () => {
    for (const t of [poster.slice(0, -5) + 'xxxxx', await token(['app.StockUploadValidator'], { expired: true }), await token(['app.StockUploadValidator'], { audience: 'wrong' })]) {
      expect((await supertest(app).get('/api/stock-upload/session').set('Authorization', 'Bearer ' + t)).status).toBe(401)
    }
  })
  it('does not accept suffix-matching authorization from another application', async () => {
    const wrong = await token(['other.StockUploadValidator', 'other.StockUploadPoster'])
    expect((await supertest(app).get('/api/stock-upload/session').set('Authorization', 'Bearer ' + wrong)).status).toBe(403)
  })
  it('lets validator-only callers validate but never post', async () => {
    expect((await validate(uuid, validator)).status).toBe(200)
    const denied = await post('upload', validator).field('confirmed', 'true')
    expect(denied.status).toBe(403); expect(denied.body.error.code).toBe('STOCK_UPLOAD_POSTER_REQUIRED'); expect(writes).toBe(0)
  })
  it('replaces the original fixture guard with authorized reusable posting and preserves actual CAP fields', async () => {
    vi.stubEnv('QUALIFIED_POSTING_FIXTURE_ID', '')
    const validated = await validate(); expect(validated.status).toBe(200)
    expect(lastPayload.requestId).toBe(uuid); expect(lastPayload.handlingUnits[0].huType).toBe('0001'); expect(lastPayload.handlingUnits[0].stockItems).toHaveLength(2)
    const posted = await post('upload').field('confirmed', 'true')
    expect(posted.status).toBe(200); expect(posted.body).toEqual(success(lastPayload))
    expect(posted.body).not.toHaveProperty('erpPostingConfirmed'); expect(writes).toBe(1)
  })
  it('defaults the posting release gate to disabled', async () => {
    vi.stubEnv('STOCK_UPLOAD_POSTING_ENABLED', '')
    const denied = await post('upload').field('confirmed', 'true')
    expect(denied.body.error.code).toBe('POSTING_DISABLED'); expect(writes).toBe(0)
  })
  it('requires explicit confirmation', async () => {
    const denied = await post('upload')
    expect(denied.body.error.code).toBe('EXPLICIT_CONFIRMATION_REQUIRED'); expect(writes).toBe(0)
  })
  it('requires UUID before validation rather than generating one at upload', async () => {
    expect((await validate('bad')).body.error.code).toBe('INVALID_REQUEST_ID'); expect(sapCalls).toBe(0)
  })
  it('rejects missing validation and payload changes after validation', async () => {
    expect((await post('upload').field('confirmed', 'true')).body.error.code).toBe('SAP_VALIDATION_REQUIRED')
    await validate()
    expect((await post('upload', poster, uuid, csv.replace('0.15', '9')).field('confirmed', 'true')).body.error.code).toBe('SAP_VALIDATION_REQUIRED')
    expect(writes).toBe(0)
  })
  it('binds validation to the authenticated principal', async () => {
    await validate()
    const other = await new SignJWT({ scope: ['app.StockUploadValidator', 'app.StockUploadPoster'] }).setProtectedHeader({ alg: 'RS256', kid: 'test' }).setIssuer('https://identity.example/').setAudience('upload-ui').setSubject('other-user').setIssuedAt().setExpirationTime('5m').sign(privateKey)
    expect((await post('upload', other).field('confirmed', 'true')).body.error.code).toBe('SAP_VALIDATION_REQUIRED')
  })
  it('rejects duplicate and concurrent submissions without a second CAP write', async () => {
    await validate()
    const [a, b] = await Promise.all([post('upload').field('confirmed', 'true'), post('upload').field('confirmed', 'true')])
    expect([a.status, b.status].sort()).toEqual([200, 409]); expect(writes).toBe(1)
    expect((await post('upload').field('confirmed', 'true')).status).toBe(409); expect(writes).toBe(1)
  })
  it.each([401, 403, 409, 502])('preserves HTTP %s errors and never automatically replays writes', async status => {
    await validate(); writeStatus = status
    writeResponse = { error: { code: status === 403 ? 'STOCK_UPLOAD_POSTER_REQUIRED' : 'BACKEND_ERROR', message: 'Safe backend error' } }
    const response = await post('upload').field('confirmed', 'true')
    expect(response.status).toBe(status); expect(writes).toBe(1)
    expect(response.body.error.code).not.toBe('UNAPPROVED_POSTING_FIXTURE')
    if (status >= 500 || status === 409) { expect(response.body.error.outcomeUnknown).toBe(true); expect(response.body.error.persistenceConfirmed).toBeNull() }
  })
  it.each([new TypeError('network failed'), new DOMException('timed out', 'TimeoutError')])('marks network/timeout failures unknown and reconciles original UUID', async error => {
    await validate(); writeError = error
    const response = await post('upload').field('confirmed', 'true')
    expect(response.status).toBe(502); expect(response.body.error.persistenceConfirmed).toBeNull()
    expect((await post('upload').field('confirmed', 'true')).status).toBe(409); expect(writes).toBe(1)
    const read = await supertest(app).get('/api/stock-upload/outcome/' + uuid).set('Authorization', 'Bearer ' + poster)
    expect(read.status).toBe(200); expect(read.body.persistenceConfirmed).toBe(true); expect(writes).toBe(1)
  })
  it.each([{ persistenceConfirmed: false }, { commitPending: true }, { createdHandlingUnits: [] }, { requestId: 'wrong' }, { warehouse: 'wrong' }, { stockItems: [] }])('rejects fabricated or malformed success %j', async patch => {
    await validate(); writeResponse = { ...success({ requestId: uuid, warehouse: '0001' }), ...patch }
    const r = await post('upload').field('confirmed', 'true')
    expect(r.status).toBe(502); expect(r.body.error.outcomeUnknown).toBe(true); expect(writes).toBe(1)
  })
  it('enforces a configurable upload limit server-side', async () => {
    vi.stubEnv('MAX_UPLOAD_SIZE_MB', '0.0001')
    const r = await validate()
    expect(r.status).toBe(413); expect(r.body.error.code).toBe('FILE_TOO_LARGE'); expect(sapCalls).toBe(0)
  })
  it('restricts EWM_ONLY posting while retaining validation', async () => {
    const r = await supertest(app).post('/api/stock-upload/validate-sap').set('Authorization', 'Bearer ' + poster)
      .field('warehouse', '0001').field('postingDate', '2026-01-15').field('requestId', uuid).field('doNotPostDataInERP', 'true').attach('file', Buffer.from(csv), 'sample.csv')
    expect(r.status).toBe(200)
    const write = await supertest(app).post('/api/stock-upload/upload').set('Authorization', 'Bearer ' + poster).field('confirmed', 'true')
      .field('warehouse', '0001').field('postingDate', '2026-01-15').field('requestId', uuid).field('doNotPostDataInERP', 'true').attach('file', Buffer.from(csv), 'sample.csv')
    expect(write.body.error.code).toBe('ERP_MODE_NOT_QUALIFIED'); expect(writes).toBe(0)
  })
  it.each([{success:false},{backendValidated:false},{persistenceConfirmed:true},{commitPending:true},{requestId:'wrong'},{warehouse:'wrong'},{outcome:'LOCAL_CHECKS_PASSED_BACKEND_PENDING'}])('does not issue a receipt from unconfirmed SAP validation %j', async patch => {
    validationPatch = patch
    expect((await validate()).status).toBe(409)
    expect((await post('upload').field('confirmed','true')).body.error.code).toBe('SAP_VALIDATION_REQUIRED')
    expect(writes).toBe(0)
  })
  it('does not disclose other users submission records', async () => {
    const read = await supertest(app).get('/api/stock-upload/outcome/' + uuid).set('Authorization', 'Bearer ' + validator)
    expect(read.status).toBe(404)
  })
})
describe('durable receipt/claim semantics across connections', () => {
  it('rejects expired, future, target-changed and principal-changed validation', () => {
    const store = new SubmissionStore(':memory:')
    const key = { principal: 'user', requestId: uuid, target: 'CAP@1.0.3', hash: 'exact' }
    store.saveReceipt({ ...key, validatedAt: 1000 })
    expect(() => store.assertReceipt(key, 600, 1600)).toThrow()
    expect(() => store.assertReceipt(key, 600, 900)).toThrow()
    expect(() => store.assertReceipt({ ...key, target: 'other' }, 600, 1100)).toThrow()
    expect(() => store.assertReceipt({ ...key, principal: 'other' }, 600, 1100)).toThrow()
    store.close()
  })
  it('retains reservation across reopen and rejects a second connection', () => {
    const filename = path.join(directory, 'durability.sqlite')
    const a = new SubmissionStore(filename), b = new SubmissionStore(filename)
    const key = { principal: 'user', requestId: uuid, target: 'CAP@1.0.3', hash: 'exact' }
    a.saveReceipt({ ...key, validatedAt: Date.now() })
    const payload = { request: { warehouse: '0001', requestId: uuid, mode: 'POST', postingDate: '2026-01-15', erpPostingMode: 'POST_TO_ERP', handlingUnits: [] } } as const
    a.claim(key, payload as any, 600000); a.close()
    expect(() => b.claim(key, payload as any, 600000)).toThrow()
    expect(b.lookup(uuid, 'user').state).toBe('RESERVED_NO_RETRY'); b.close()
  })
  it('canonical hash binds UUID, fields and row order while normalizing only mode/object key ordering', () => {
    const p = transformSourceRows([{ __sourceRow: '1', POSTYPE: '1', HUIDENT: 'r', HUTYP: '1', PMAT: 'BOX', LGPLA: 'BIN-A' },
      { __sourceRow: '2', POSTYPE: '4', HUIDENT: 'r', MATNR: 'DEMO', QUAN: '1', UNIT: 'LB', CAT: 'F2', OWNER: 'DEMO_OWNER', OWNER_ROLE: 'BP', ENTITELED: 'DEMO_OWNER', ENTITLED_ROLE: 'BP' }], { warehouse: '0001', postingDate: '2026-01-15', doNotPostDataInERP: false })
    p.request.requestId = uuid; const original = validationHash(p)
    expect(validationHash({ request: { ...p.request, mode: 'POST' } })).toBe(original)
    for (const field of ['warehouse', 'postingDate', 'erpPostingMode', 'requestId']) {
      const q = structuredClone(p); (q.request as any)[field] = field === 'requestId' ? '9b799725-c4ba-42a6-b10b-f728c3cf9188' : 'changed'
      expect(validationHash(q)).not.toBe(original)
    }
    for (const field of Object.keys(p.request.handlingUnits[0]!.stockItems[0]!)) {
      const q = structuredClone(p); (q.request.handlingUnits[0]!.stockItems[0] as any)[field] = 'changed'
      expect(validationHash(q)).not.toBe(original)
    }
  })
})
