import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import * as XLSX from 'xlsx'
import { parseCsv } from './csv-parser.js'
import { parseXlsx } from './xlsx-parser.js'
import { parseXml } from './xml-parser.js'
import { transformSourceRows, normalizeGoodsReceiptDate, normalizeGoodsReceiptTime, normalizeHuType } from './transformer.js'
import { validateStockUploadRequest } from './validator.js'
import { getAccessToken, clearCachedToken } from './auth.js'
import { getServerConfig } from './config.js'

const validRows = [
  { __sourceRow: '1', POSTYPE: '1', HUIDENT: '001', TOPHUIDENT: '001', HUTYP: '0001', LGPLA: 'BIN-A', PMAT: 'CARTON' },
  { __sourceRow: '2', POSTYPE: '4', HUIDENT: '001', MATNR: '00042', QUAN: '5', UNIT: 'LB', CAT: 'F2', OWNER: 'DEMO_OWNER', OWNER_ROLE: 'BP', ENTITELED: 'DEMO_OWNER', ENTITLED_ROLE: 'BP', GR_DATE: '2026-01-01', GR_TIME: '10:00:00' },
  { __sourceRow: '3', POSTYPE: '4', HUIDENT: '001', MATNR: '00042', QUAN: '10', UNIT: 'LB', CAT: 'F2', OWNER: 'DEMO_OWNER', OWNER_ROLE: 'BP', ENTITELED: 'DEMO_OWNER', ENTITLED_ROLE: 'BP', GR_DATE: '2026-01-01', GR_TIME: '10:00:00' },
]

const form = { warehouse: '0001', postingDate: '2026-01-15', doNotPostDataInERP: false }

describe('stock upload parsing', () => {
  it('parses CSV and preserves string identifiers', () => {
    const csv = 'POSTYPE,HUIDENT,MATNR,QUAN\n1,001,,\n4,001,00042,5'
    const result = parseCsv(Buffer.from(csv), 'stock.csv')
    expect(result.sourceRows[0]?.HUIDENT).toBe('001')
    expect(result.sourceRows[1]?.MATNR).toBe('00042')
  })

  it('parses XML rows without DTD entities', () => {
    const xml = '<upload><row><POSTYPE>1</POSTYPE><HUIDENT>001</HUIDENT></row><row><POSTYPE>4</POSTYPE><HUIDENT>001</HUIDENT></row></upload>'
    const result = parseXml(Buffer.from(xml), 'stock.xml')
    expect(result.sourceRows).toHaveLength(2)
  })

  it('rejects XML DTD declarations', () => {
    expect(() => parseXml(Buffer.from('<!DOCTYPE upload><upload />'), 'stock.xml')).toThrow()
  })

  it('parses XLSX text and numeric cells', () => {
    const worksheet = XLSX.utils.json_to_sheet([{ POSTYPE: '1', HUIDENT: '001' }, { POSTYPE: '4', HUIDENT: '001', MATNR: '00042', QUAN: 5 }])
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Sheet1')
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
    const result = parseXlsx(buffer, 'stock.xlsx')
    expect(result.sourceRows[0]?.HUIDENT).toBe('001')
  })
})

describe('source transformation and validation', () => {
  it('creates one HU and groups multiple stock rows', () => {
    const payload = transformSourceRows(validRows, form)
    expect(payload.request.handlingUnits).toHaveLength(1)
    expect(payload.request.handlingUnits[0]?.stockItems).toHaveLength(2)
    expect(payload.request.handlingUnits[0]?.reference).toBe('001')
    validateStockUploadRequest(payload)
  })

  it('normalizes single-digit HU types', () => {
    expect(normalizeHuType('0')).toBe('0000')
    expect(normalizeHuType('1')).toBe('0001')
    expect(normalizeHuType('9')).toBe('0009')
    expect(normalizeHuType('0001')).toBe('0001')
  })

  it('normalizes YYYYMMDD goods receipt dates', () => {
    expect(normalizeGoodsReceiptDate('20260101')).toBe('2026-01-01')
  })

  it('normalizes HHmmss goods receipt times', () => {
    expect(normalizeGoodsReceiptTime('100000')).toBe('10:00:00')
    expect(normalizeGoodsReceiptTime('093015')).toBe('09:30:15')

    const payload = transformSourceRows([
      validRows[0]!,
      { ...validRows[1]!, GR_TIME: '100000' },
      { ...validRows[2]!, GR_TIME: '100000' },
    ], form)
    expect(payload.request.handlingUnits[0]?.stockItems[0]?.goodsReceiptTime).toBe('10:00:00')
  })

  it('preserves numeric identifiers as strings', () => {
    const payload = transformSourceRows(validRows, form)
    expect(payload.request.handlingUnits[0]?.reference).toBe('001')
    expect(payload.request.handlingUnits[0]?.stockItems[0]?.product).toBe('00042')
  })

  it('rejects missing HU references', () => {
    expect(() => transformSourceRows([validRows[0]!, { ...validRows[1]!, HUIDENT: 'missing' }], form)).toThrow()
  })

  it('rejects nested HUs', () => {
    const nested = { ...validRows[0]!, PARHUIDENT: 'root' }
    expect(() => transformSourceRows([nested, validRows[1]!, validRows[2]!], form)).toThrow()
  })

  it('rejects populated unsupported columns', () => {
    expect(() => transformSourceRows([{ ...validRows[0]! }, { ...validRows[1]!, SERNR: 'SN1' }], form)).toThrow()
  })

  it('rejects invalid quantity', () => {
    const payload = transformSourceRows([{ ...validRows[0]! }, { ...validRows[1]!, QUAN: '1e3' }, validRows[2]!], form)
    expect(() => validateStockUploadRequest(payload)).toThrow()
  })

  it('rejects external numbering', () => {
    expect(() => transformSourceRows([{ ...validRows[0]!, EXTNO: 'external-1' }, validRows[1]!, validRows[2]!], form)).toThrow()
  })
})

describe('OAuth and configuration protection', () => {
  beforeEach(() => {
    vi.stubEnv('OAUTH_TOKEN_URL', 'https://oauth.example/token')
    vi.stubEnv('INITIAL_STOCK_UPLOAD_CLIENT_ID', 'client')
    vi.stubEnv('INITIAL_STOCK_UPLOAD_CLIENT_SECRET', 'secret')
    vi.stubEnv('STOCK_UPLOAD_URL', 'https://cap.example/initial-stock/uploadInitialStock')
    vi.stubEnv('VALIDATE_UPLOAD_URL', 'https://cap.example/initial-stock/validateUpload')
    vi.stubEnv('VALIDATE_UPLOAD_IN_SAP_URL', 'https://cap.example/initial-stock/validateUploadInSAP')
    clearCachedToken()
  })

  afterEach(() => vi.unstubAllEnvs())

  it('acquires and caches OAuth tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ access_token: 'token', expires_in: 3600 }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await getAccessToken()).toBe('token')
    expect(await getAccessToken()).toBe('token')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('posting is disabled by default without any fixture setting', () => {
    vi.stubEnv('STOCK_UPLOAD_POSTING_ENABLED', '')
    expect(getServerConfig().postingEnabled).toBe(false)
    expect(getServerConfig().maxUploadSizeBytes).toBe(10 * 1024 * 1024)
  })
})
