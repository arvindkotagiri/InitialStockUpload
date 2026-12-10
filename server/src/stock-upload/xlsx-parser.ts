import * as XLSX from 'xlsx'
import { StockUploadError } from './errors.js'
import type { ParsingResult, SourceRow } from './types.js'

export function parseXlsx(buffer: Buffer, fileName: string): ParsingResult {
  let workbook: XLSX.WorkBook
  try {
    workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: true })
  } catch {
    throw new StockUploadError(400, 'XLSX_PARSE_ERROR', 'The XLSX file could not be parsed.')
  }

  const sheetName = workbook.SheetNames[0]
  if (!sheetName) {
    throw new StockUploadError(400, 'XLSX_NO_WORKSHEET', 'The XLSX file contains no worksheet.')
  }

  const sheet = workbook.Sheets[sheetName]
  if (!sheet) {
    throw new StockUploadError(400, 'XLSX_NO_WORKSHEET', 'The XLSX file contains no readable worksheet.')
  }

  const range = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1')
  if (range.e.r < 1) {
    throw new StockUploadError(400, 'XLSX_NO_DATA', 'The XLSX worksheet does not contain source data.')
  }

  const headerRow = range.s.r
  const headers = new Map<number, string>()
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    const address = XLSX.utils.encode_cell({ r: headerRow, c: column })
    const cell = sheet[address]
    if (cell) {
      const value = cell.t === 'n' ? String(cell.v) : String(XLSX.utils.format_cell(cell))
      const header = value.trim()
      if (header) headers.set(column, header)
    }
  }

  if (headers.size === 0) {
    throw new StockUploadError(400, 'XLSX_NO_HEADERS', 'The XLSX worksheet does not contain a header row.')
  }

  const sourceRows: SourceRow[] = []
  for (let rowIndex = headerRow + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const row: SourceRow = { __sourceRow: String(rowIndex + 1) }
    let hasValue = false

    for (const [column, header] of headers) {
      const address = XLSX.utils.encode_cell({ r: rowIndex, c: column })
      const cell = sheet[address]
      if (!cell || cell.v == null || cell.v === '') {
        row[header] = ''
        continue
      }

      hasValue = true
      if (cell.t === 'n') {
        row[header] = String(cell.v)
      } else if (cell.t === 'd') {
        row[header] = cell.v instanceof Date
          ? cell.v.toISOString().slice(0, 10)
          : String(cell.v)
      } else {
        row[header] = String(cell.v)
      }
    }

    if (hasValue) sourceRows.push(row)
  }

  return { sourceRows, sourceFileName: fileName, sourceFileType: 'xlsx' }
}
