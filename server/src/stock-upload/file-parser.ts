import { parseCsv } from './csv-parser.js'
import { parseXlsx } from './xlsx-parser.js'
import { parseXml } from './xml-parser.js'
import { StockUploadError } from './errors.js'
import type { ParsingResult } from './types.js'

export function parseUploadedFile(file: Express.Multer.File): ParsingResult {
  const extension = file.originalname.split('.').pop()?.toLowerCase()
  if (!extension || !['csv', 'xml', 'xlsx'].includes(extension)) {
    throw new StockUploadError(400, 'UNSUPPORTED_FILE_TYPE', 'Only CSV, XML, and XLSX files are supported.')
  }

  if (extension === 'xlsx') {
    if (file.buffer.subarray(0, 2).toString('hex') !== '504b') {
      throw new StockUploadError(400, 'INVALID_XLSX_CONTENT', 'The uploaded .xlsx file content is not a valid Excel workbook.')
    }
    return parseXlsx(file.buffer, file.originalname)
  }

  if (extension === 'xml') {
    const text = file.buffer.toString('utf8')
    if (!text.trimStart().startsWith('<')) {
      throw new StockUploadError(400, 'INVALID_XML_CONTENT', 'The uploaded .xml file does not contain XML content.')
    }
    return parseXml(file.buffer, file.originalname)
  }

  if (file.buffer.includes(0)) {
    throw new StockUploadError(400, 'INVALID_CSV_CONTENT', 'The uploaded .csv file must contain text data.')
  }
  return parseCsv(file.buffer, file.originalname)
}
