import { describe, it, expect } from 'vitest'
import * as XLSX from 'xlsx'
import { parseXlsx } from './xlsx-parser.js'
import { transformSourceRows, normalizeHuType } from './transformer.js'
import { validateStockUploadRequest } from './validator.js'
function workbook(date1904 = false) {
  const ws = XLSX.utils.aoa_to_sheet([
    ['POSTYPE','HUIDENT','TOPHUIDENT','HUTYP','LGPLA','PMAT','MATNR','QUAN','UNIT','CAT','OWNER','OWNER_ROLE','ENTITELED','ENTITLED_ROLE','ROW','GR_DATE','GR_TIME'],
    [1,1,1,1,'BIN-A','BOX','','','','','','','','',1],
    [4,1,1,'','','',42,5,'LB','F2','DEMO_OWNER','BP','DEMO_OWNER','BP',2,20260101,100000],
    [4,1,1,'','','',42,10,'LB','F2','DEMO_OWNER','BP','DEMO_OWNER','BP',3,20260101,100000],
  ])
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Data')
  wb.Workbook = { WBProps: { date1904 } }
  return { wb, ws }
}
function rows(wb: XLSX.WorkBook) { return parseXlsx(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'synthetic.xlsx').sourceRows }
const form = { warehouse: '0001', postingDate: '2026-01-15', doNotPostDataInERP: false }
describe('Excel contract regression', () => {
  it('retains formatted leading zeros and normalizes only HU type', () => {
    const { wb, ws } = workbook()
    for (const addr of ['B2','C2','B3','C3','B4','C4']) ws[addr]!.z = '000'
    ws['D2']!.z = '0000'; ws['G3']!.z = '00000'; ws['G4']!.z = '00000'
    const payload = transformSourceRows(rows(wb), form); validateStockUploadRequest(payload)
    const hu = payload.request.handlingUnits[0]!
    expect(hu.reference).toBe('001'); expect(hu.huType).toBe('0001')
    expect(hu.sourceRow).toBe('1'); expect(hu.stockItems.map(s => [s.sourceRow,s.quantity,s.product])).toEqual([['2','5','00042'],['3','10','00042']])
  })
  it.each(['1','01','001','0001'])('pads digit HU type %s to four characters', value => expect(normalizeHuType(value)).toBe('0001'))
  it.each([false,true])('converts Excel date/time with workbook1904=%s without timezone shifting', epoch => {
    const { wb, ws } = workbook(epoch)
    const serial = epoch ? 44561 : 46023 // 2026-01-01 in 1904 / 1900 epoch
    for (const addr of ['P3','P4']) ws[addr] = { t: 'n', v: serial, z: 'yyyy-mm-dd' }
    for (const addr of ['Q3','Q4']) ws[addr] = { t: 'n', v: 10/24, z: 'hh:mm:ss' }
    const p = transformSourceRows(rows(wb), form)
    expect(p.request.handlingUnits[0]!.stockItems[0]!.goodsReceiptDate).toBe('2026-01-01')
    expect(p.request.handlingUnits[0]!.stockItems[0]!.goodsReceiptTime).toBe('10:00:00')
  })
  it('rejects formulas and unsafe numeric identifiers', () => {
    const { wb, ws } = workbook(); ws['H3'] = { t: 'n', v: 5, f: '2+3' }
    expect(() => rows(wb)).toThrow()
    delete ws['H3']!.f; ws['G3']!.v = 123456789012345678
    expect(() => rows(wb)).toThrow()
  })
  it('preserves quantity value rather than display rounding', () => {
    const { wb, ws } = workbook(); ws['H3'] = { t: 'n', v: 0.125, z: '0.0' }
    expect(transformSourceRows(rows(wb), form).request.handlingUnits[0]!.stockItems[0]!.quantity).toBe('0.125')
  })
  it.each(['invalid unit','negative quantity','zero quantity','invalid date','duplicate source','wrong parent','unknown column'])('rejects %s', scenario => {
    const { wb } = workbook(); const r = rows(wb)
    if (scenario==='invalid unit') r[1]!.UNIT = 'BAD'
    if (scenario==='negative quantity') r[1]!.QUAN = '-1'
    if (scenario==='zero quantity') r[1]!.QUAN = '0'
    if (scenario==='invalid date') r[1]!.GR_DATE = '20260230'
    if (scenario==='duplicate source') r[1]!.ROW = '1'
    if (scenario==='wrong parent') r[1]!.TOPHUIDENT = 'other'
    if (scenario==='unknown column') r[1]!.MISSPELLED_QUANTITY = '4'
    expect(() => validateStockUploadRequest(transformSourceRows(r, form))).toThrow()
  })
})
