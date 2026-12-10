import { StockUploadError } from './errors.js'
import type { HandlingUnit, SourceRow, StockUploadFormInput, StockUploadRequest, StockItem, ValidationDetail } from './types.js'

const UNSUPPORTED_COLUMNS = new Set([
  'STOCK_DOCCAT','STOCK_DOCNO','STOCK_ITMNO','STOCK_USAGE','COO','VFDAT','REFROW','G_WEIGHT','N_WEIGHT','UNIT_GW','T_WEIGHT','UNIT_TW','G_VOLUME','N_VOLUME','UNIT_GV','T_VOLUME','UNIT_TV','G_CAPA','N_CAPA','T_CAPA','LENGTH','WIDTH','HEIGHT','UNIT_LWH','MAX_WEIGHT','TOLW','TARE_VAR','MAX_VOLUME','TOLV','CLOSED_PACKAGE','MAX_CAPA','MAX_LENGTH','MAX_WIDTH','MAX_HEIGHT','UNIT_MAX_LWH','SERNR','CWQUAN','CWUNIT','CWEXACT','ZEUGN','EXTNO',
])

function normalizedKey(key: string): string {
  return key.trim().replace(/^.*\./, '').replace(/^@_/, '').toUpperCase()
}

function value(row: SourceRow, field: string): string {
  const direct = Object.entries(row).find(([key]) => normalizedKey(key) === field)
  if (!direct) return ''
  const raw = direct[1]
  if (raw == null) return ''
  return String(raw).trim()
}

function sourceRow(row: SourceRow): string {
  const raw = value(row, 'ROW') || row.__sourceRow
  return raw == null ? '' : String(raw)
}

function blankOptional(value: string): string | undefined {
  return value ? value : undefined
}

export function normalizeGoodsReceiptDate(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''

  if (/^\d{8}$/.test(trimmed)) {
    const year = trimmed.slice(0, 4)
    const month = trimmed.slice(4, 6)
    const day = trimmed.slice(6, 8)
    const isoDate = `${year}-${month}-${day}`
    const date = new Date(`${isoDate}T00:00:00Z`)
    if (!Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === isoDate) {
      return isoDate
    }
  }

  return trimmed
}

export function normalizeHuType(value: string): string {
  const trimmed = value.trim()
  return /^\d{1,4}$/.test(trimmed) ? trimmed.padStart(4, '0') : trimmed
}

export function normalizeGoodsReceiptTime(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''

  if (/^\d{1,6}$/.test(trimmed)) {
    const compact = trimmed.padStart(6, '0')
    const hour = Number(compact.slice(0, 2))
    const minute = Number(compact.slice(2, 4))
    const second = Number(compact.slice(4, 6))
    if (hour <= 23 && minute <= 59 && second <= 59) {
      return `${compact.slice(0, 2)}:${compact.slice(2, 4)}:${compact.slice(4, 6)}`
    }
  }

  return trimmed
}

export function transformSourceRows(rows: SourceRow[], input: StockUploadFormInput): StockUploadRequest {
  if (rows.length === 0) {
    throw new StockUploadError(400, 'NO_SOURCE_ROWS', 'The uploaded file contains no source rows.')
  }

  if (rows.length > 1001) throw new StockUploadError(400, 'SOURCE_ROW_LIMIT', 'Use one HU and at most 1000 stock rows.')
  const details: ValidationDetail[] = []
  const handlingUnits = new Map<string, HandlingUnit>()

  for (const row of rows) {
    const rowNumber = sourceRow(row)
    const postType = value(row, 'POSTYPE')

    for (const [column, raw] of Object.entries(row)) {
      const field = normalizedKey(column)
      if (field === '__SOURCEROW') continue
      const mapped = new Set(['POSTYPE','MATNR','OWNER','OWNER_ROLE','BATCH','CAT','ENTITELED','ENTITLED_ROLE','QUAN','UNIT','HUTYP','LGPLA','GR_DATE','GR_TIME','PMAT','HUIDENT','PARHUIDENT','TOPHUIDENT','ROW'])
      if (!mapped.has(field) && !UNSUPPORTED_COLUMNS.has(field) && raw != null && String(raw).trim() !== '') details.push({ code: 'UNKNOWN_COLUMN', message: 'Unknown populated column; correct its name rather than discarding it.', sourceRow: rowNumber, field })
      if (UNSUPPORTED_COLUMNS.has(field) && raw != null && String(raw).trim() !== '') {
        if (field === 'EXTNO') {
          details.push({ code: 'EXTERNAL_NUMBER_UNQUALIFIED', message: 'External-number handling unit posting is not qualified and was rejected.', sourceRow: rowNumber, field })
        } else {
          details.push({ code: 'UNSUPPORTED_COLUMN', message: 'This populated column is not supported for Initial Stock Upload.', sourceRow: rowNumber, field })
        }
      }
    }

    if (!postType) {
      details.push({ code: 'MISSING_POSTYPE', message: 'POSTYPE is required.', sourceRow: rowNumber, field: 'POSTYPE' })
      continue
    }

    if (postType === '1') {
      const huIdent = value(row, 'HUIDENT')
      if (!huIdent) {
        details.push({ code: 'MISSING_HUIDENT', message: 'POSTYPE 1 requires HUIDENT.', sourceRow: rowNumber, field: 'HUIDENT' })
      } else if (handlingUnits.has(huIdent)) {
        details.push({ code: 'DUPLICATE_HU', message: 'HUIDENT is defined more than once.', sourceRow: rowNumber, field: 'HUIDENT' })
      } else {
        const topReference = value(row, 'TOPHUIDENT') || huIdent
        const parentReference = value(row, 'PARHUIDENT')
        if (parentReference) {
          details.push({ code: 'NESTED_HU_NOT_QUALIFIED', message: 'Nested Handling Units are not qualified and were rejected.', sourceRow: rowNumber, field: 'PARHUIDENT' })
        }
        if (topReference !== huIdent) {
          details.push({ code: 'INCONSISTENT_ROOT_REFERENCE', message: 'A root Handling Unit must have a top reference equal to HUIDENT.', sourceRow: rowNumber, field: 'TOPHUIDENT' })
        }

        handlingUnits.set(huIdent, {
          sourceRow: rowNumber,
          reference: huIdent,
          topReference,
          ...(parentReference ? { parentReference } : {}),
          huType: normalizeHuType(value(row, 'HUTYP')),
          storageBin: value(row, 'LGPLA'),
          packagingMaterial: value(row, 'PMAT'),
          stockItems: [],
        })
      }
    } else if (postType === '4') {
      const huIdent = value(row, 'HUIDENT')
      if (!huIdent) {
        details.push({ code: 'MISSING_STOCK_HUIDENT', message: 'POSTYPE 4 requires HUIDENT.', sourceRow: rowNumber, field: 'HUIDENT' })
      } else if (!handlingUnits.has(huIdent)) {
        details.push({ code: 'MISSING_HU_REFERENCE', message: 'The stock row references a Handling Unit that was not found.', sourceRow: rowNumber, field: 'HUIDENT' })
      } else {
        const root = handlingUnits.get(huIdent)!
        if ((value(row, 'TOPHUIDENT') && value(row, 'TOPHUIDENT') !== root.topReference) || value(row, 'PARHUIDENT')) {
          details.push({ code: 'INCONSISTENT_STOCK_PARENT', message: 'Stock ancestry must match its root HU.', sourceRow: rowNumber, field: 'TOPHUIDENT' })
        }
        const stockItem: StockItem = {
          sourceRow: rowNumber,
          product: value(row, 'MATNR'),
          quantity: value(row, 'QUAN'),
          unit: value(row, 'UNIT'),
          stockCategory: value(row, 'CAT'),
          owner: value(row, 'OWNER'),
          ownerRole: value(row, 'OWNER_ROLE'),
          entitledParty: value(row, 'ENTITELED'),
          entitledRole: value(row, 'ENTITLED_ROLE'),
          ...(blankOptional(value(row, 'BATCH')) ? { batch: value(row, 'BATCH') } : {}),
          ...(blankOptional(normalizeGoodsReceiptDate(value(row, 'GR_DATE'))) ? { goodsReceiptDate: normalizeGoodsReceiptDate(value(row, 'GR_DATE')) } : {}),
          ...(blankOptional(normalizeGoodsReceiptTime(value(row, 'GR_TIME'))) ? { goodsReceiptTime: normalizeGoodsReceiptTime(value(row, 'GR_TIME')) } : {}),
        }
        handlingUnits.get(huIdent)?.stockItems.push(stockItem)
      }
    } else {
      details.push({ code: 'INVALID_POSTYPE', message: 'POSTYPE must be 1 or 4.', sourceRow: rowNumber, field: 'POSTYPE' })
    }
  }

  const ids = rows.map(sourceRow)
  if (new Set(ids).size !== ids.length) details.push({ code: 'DUPLICATE_SOURCE_ROW', message: 'Source ROW identifiers must be unique.' })

  if (handlingUnits.size === 0) {
    details.push({ code: 'NO_HANDLING_UNIT', message: 'At least one POSTYPE 1 Handling Unit is required.' })
  }

  if (handlingUnits.size > 1) {
    details.push({ code: 'MULTIPLE_HU_NOT_QUALIFIED', message: 'Only one new root Handling Unit is qualified for the current integration scope.' })
  }

  for (const hu of handlingUnits.values()) {
    if (hu.stockItems.length === 0) {
      details.push({ code: 'HU_WITHOUT_STOCK', message: 'The Handling Unit has no POSTYPE 4 stock rows.', sourceRow: hu.sourceRow, field: 'HUIDENT' })
    }

    const first = hu.stockItems[0]
    if (first) {
      for (const item of hu.stockItems.slice(1)) {
        const attributes = ['product','unit','stockCategory','owner','ownerRole','entitledParty','entitledRole','batch','goodsReceiptDate','goodsReceiptTime'] as const
        if (attributes.some((attribute) => item[attribute] !== first[attribute])) {
          details.push({ code: 'MIXED_STOCK_ATTRIBUTES', message: 'Mixed stock attributes within one Handling Unit are not currently qualified.', sourceRow: item.sourceRow, field: 'stockAttributes' })
        }
      }
    }
  }

  if (details.length > 0) {
    throw new StockUploadError(400, 'SOURCE_VALIDATION_FAILED', 'The uploaded file contains validation errors.', details)
  }

  const handlingUnitList = [...handlingUnits.values()]
  return {
    request: {
      warehouse: input.warehouse,
      mode: 'VALIDATE',
      erpPostingMode: input.doNotPostDataInERP ? 'EWM_ONLY' : 'POST_TO_ERP',
      postingDate: input.postingDate,
      handlingUnits: handlingUnitList,
    },
  }
}
