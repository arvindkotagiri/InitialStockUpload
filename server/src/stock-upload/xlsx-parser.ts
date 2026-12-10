import * as XLSX from 'xlsx'
import { StockUploadError } from './errors.js'
import type { ParsingResult, SourceRow } from './types.js'

const identifiers = new Set(['MATNR', 'HUIDENT', 'TOPHUIDENT', 'PARHUIDENT', 'HUTYP', 'OWNER', 'ENTITELED', 'LGPLA'])
export function parseXlsx(buffer: Buffer, fileName: string): ParsingResult {
  let workbook: XLSX.WorkBook
  try { workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: true, sheetRows: 1003, sheets: 0 }) }
  catch { throw new StockUploadError(400, 'XLSX_PARSE_ERROR', 'The XLSX file could not be parsed.') }
  const sheet = workbook.Sheets[workbook.SheetNames[0] ?? '']
  if (!sheet) throw new StockUploadError(400, 'XLSX_NO_WORKSHEET', 'The file has no readable worksheet.')
  const range = XLSX.utils.decode_range(sheet['!fullref'] ?? sheet['!ref'] ?? 'A1')
  if (range.e.r - range.s.r > 1001 || range.e.c - range.s.c > 100) throw new StockUploadError(400, 'WORKSHEET_TOO_LARGE', 'Use at most 1001 data rows and 101 columns.')
  const headers = new Map<number, string>()
  const seen = new Set<string>()
  for (let col = range.s.c; col <= range.e.c; col++) {
    const name = String(sheet[XLSX.utils.encode_cell({ r: range.s.r, c: col })]?.v ?? '').trim().toUpperCase()
    if (!name) continue
    if (seen.has(name)) throw new StockUploadError(400, 'DUPLICATE_COLUMN', 'Excel contains a duplicate column name.')
    seen.add(name); headers.set(col, name)
  }
  if (!headers.size) throw new StockUploadError(400, 'XLSX_NO_HEADERS', 'The worksheet has no headers.')
  const rows: SourceRow[] = []
  for (let row = range.s.r + 1; row <= range.e.r; row++) {
    const result: SourceRow = { __sourceRow: String(row + 1) }
    let populated = false
    for (const [col, name] of headers) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })]
      if (!cell || cell.v == null || cell.v === '') { result[name] = ''; continue }
      populated = true
      if (cell.f || cell.t === 'e') throw new StockUploadError(400, 'FORMULA_NOT_ALLOWED', 'Use literal Excel values, not formulas or cell errors.')
      if (cell.t === 'n') {
        const n = Number(cell.v)
        if (!Number.isFinite(n) || (Number.isInteger(n) && !Number.isSafeInteger(n))) throw new StockUploadError(400, 'EXCEL_PRECISION_LOSS', 'Store long identifiers and exact quantities as text in Excel.')
        if ((name === 'GR_DATE' || name === 'GR_TIME') && XLSX.SSF.is_date(cell.z ?? '')) {
          const date = XLSX.SSF.parse_date_code(n, { date1904: workbook.Workbook?.WBProps?.date1904 ?? false })
          if (!date) throw new StockUploadError(400, 'INVALID_EXCEL_DATE', 'Invalid Excel receipt date/time.')
          const pad = (v: number) => String(v).padStart(2, '0')
          result[name] = name === 'GR_DATE' ? String(date.y).padStart(4, '0') + '-' + pad(date.m) + '-' + pad(date.d) : pad(date.H) + ':' + pad(date.M) + ':' + pad(date.S)
        } else {
          // Only identifier fields use a simple zero format; never use display rounding for quantity.
          result[name] = identifiers.has(name) && /^0+$/.test(cell.z ?? '') ? XLSX.utils.format_cell(cell) : String(cell.v)
        }
      } else result[name] = String(cell.v)
    }
    if (populated) rows.push(result)
  }
  return { sourceRows: rows, sourceFileName: fileName, sourceFileType: 'xlsx' }
}
