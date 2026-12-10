import Papa from 'papaparse'
import { StockUploadError } from './errors.js'
import type { ParsingResult, SourceRow } from './types.js'

export function parseCsv(buffer: Buffer, fileName: string): ParsingResult {
  const text = buffer.toString('utf8')
  if (text.includes('\uFFFD')) {
    throw new StockUploadError(400, 'INVALID_CSV_ENCODING', 'The CSV file must be UTF-8 encoded.')
  }

  const result = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim().replace(/^\uFEFF/, ''),
  })

  if (result.errors.length > 0) {
    throw new StockUploadError(400, 'CSV_PARSE_ERROR', 'The CSV file could not be parsed.', result.errors.map((error) => ({
      code: 'CSV_PARSE_ERROR',
      message: error.message,
      ...(error.row == null ? {} : { sourceRow: String(error.row + 2) }),
    })))
  }

  const sourceRows: SourceRow[] = result.data.map((row, index) => ({
    ...row,
    __sourceRow: String(index + 2),
  }))

  return { sourceRows, sourceFileName: fileName, sourceFileType: 'csv' }
}
