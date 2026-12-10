import { XMLParser } from 'fast-xml-parser'
import { StockUploadError } from './errors.js'
import type { ParsingResult, SourceRow } from './types.js'

function flattenObject(value: unknown, prefix = ''): Record<string, unknown> {
  if (!value || typeof value !== 'object') return {}
  const result: Record<string, unknown> = {}

  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const name = prefix ? `${prefix}.${key}` : key
    if (Array.isArray(child)) {
      for (const [index, item] of child.entries()) {
        if (item && typeof item === 'object') {
          Object.assign(result, flattenObject(item, `${name}.${index}`))
        } else {
          result[`${name}.${index}`] = item
        }
      }
    } else if (child && typeof child === 'object') {
      Object.assign(result, flattenObject(child, name))
    } else if (key !== '#text') {
      result[name] = child
    }
  }

  return result
}

export function parseXml(buffer: Buffer, fileName: string): ParsingResult {
  const text = buffer.toString('utf8')
  if (text.includes('<!DOCTYPE') || text.includes('<!ENTITY')) {
    throw new StockUploadError(400, 'XML_EXTERNAL_ENTITIES_NOT_ALLOWED', 'XML external entities and DTD declarations are not allowed.')
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    processEntities: false,
    parseTagValue: false,
    parseAttributeValue: false,
    trimValues: true,
  })

  let parsed: unknown
  try {
    parsed = parser.parse(text)
  } catch {
    throw new StockUploadError(400, 'XML_PARSE_ERROR', 'The XML file could not be parsed.')
  }

  const candidateRows: Record<string, unknown>[] = []

  const collectArrays = (value: unknown, keyHint = ''): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object') candidateRows.push(item as Record<string, unknown>)
      }
      return
    }

    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      if (Array.isArray(child)) {
        if (/row|item|stock|handling/i.test(`${keyHint}.${key}`)) {
          collectArrays(child, `${keyHint}.${key}`)
        } else {
          collectArrays(child, `${keyHint}.${key}`)
        }
      } else if (child && typeof child === 'object') {
        collectArrays(child, `${keyHint}.${key}`)
      }
    }
  }

  collectArrays(parsed)

  const sourceRows: SourceRow[] = candidateRows.length > 0
    ? candidateRows.map((row, index) => ({ ...flattenObject(row), __sourceRow: String(index + 1) }))
    : [{ ...flattenObject(parsed), __sourceRow: '1' }]

  return { sourceRows, sourceFileName: fileName, sourceFileType: 'xml' }
}
