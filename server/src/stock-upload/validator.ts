import { StockUploadError } from './errors.js'
import type { StockUploadRequest, ValidationDetail } from './types.js'

const quantityPattern = /^\d{1,17}(?:\.\d{1,14})?$/

function maxLength(value: string, maximum: number): boolean {
  return value.length <= maximum
}

export function validateStockUploadRequest(payload: StockUploadRequest): void {
  const details: ValidationDetail[] = []
  const request = payload.request

  if (!/^\d{1,4}$/.test(request.warehouse)) {
    details.push({ code: 'INVALID_WAREHOUSE', message: 'Warehouse must contain numeric characters only.', field: 'warehouse' })
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(request.postingDate)) {
    details.push({ code: 'INVALID_POSTING_DATE', message: 'Posting date must use YYYY-MM-DD.', field: 'postingDate' })
  } else {
    const date = new Date(`${request.postingDate}T00:00:00Z`)
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== request.postingDate) {
      details.push({ code: 'INVALID_POSTING_DATE', message: 'Posting date is not a valid calendar date.', field: 'postingDate' })
    }
  }
  if (request.erpPostingMode === 'EWM_ONLY' && request.mode === 'POST') {
    details.push({ code: 'EWM_ONLY_NOT_ENABLED', message: 'EWM-only posting is not live enabled.', field: 'erpPostingMode' })
  }
  if (request.mode !== 'VALIDATE' && request.mode !== 'POST') {
    details.push({ code: 'INVALID_MODE', message: 'Request mode must be VALIDATE or POST.', field: 'mode' })
  }

  if (request.handlingUnits.length !== 1) {
    details.push({ code: 'ONE_ROOT_HU_REQUIRED', message: 'Exactly one root Handling Unit is required for the qualified scope.', field: 'handlingUnits' })
  }

  for (const hu of request.handlingUnits) {
    if (!hu.storageBin || !hu.packagingMaterial) details.push({ code: 'HU_FIELDS_REQUIRED', message: 'Storage bin and packaging material are required.' })
    if (!hu.stockItems.length || hu.stockItems.length > 1000) details.push({ code: 'STOCK_ROW_LIMIT', message: 'Use 1 through 1000 stock entries in one HU.' })
    if (!hu.reference) details.push({ code: 'MISSING_REFERENCE', message: 'Handling Unit reference is required.', sourceRow: hu.sourceRow, field: 'reference' })
    if (!maxLength(hu.reference, 20)) details.push({ code: 'FIELD_TOO_LONG', message: 'Reference exceeds 20 characters.', sourceRow: hu.sourceRow, field: 'reference' })
    if (!hu.topReference || hu.topReference !== hu.reference) {
      details.push({ code: 'INCONSISTENT_ROOT_REFERENCE', message: 'The top reference must equal the root Handling Unit reference.', sourceRow: hu.sourceRow, field: 'topReference' })
    }
    if (hu.parentReference) {
      details.push({ code: 'NESTED_HU_NOT_QUALIFIED', message: 'Nested Handling Units are not qualified.', sourceRow: hu.sourceRow, field: 'parentReference' })
    }
    if (!hu.huType) details.push({ code: 'MISSING_HU_TYPE', message: 'HU type is required.', sourceRow: hu.sourceRow, field: 'huType' })
    if (!maxLength(hu.huType, 4)) details.push({ code: 'FIELD_TOO_LONG', message: 'HU type must not exceed four characters.', sourceRow: hu.sourceRow, field: 'huType' })
    if (!maxLength(hu.storageBin, 18)) details.push({ code: 'FIELD_TOO_LONG', message: 'Storage bin exceeds 18 characters.', sourceRow: hu.sourceRow, field: 'storageBin' })
    if (!maxLength(hu.packagingMaterial, 40)) details.push({ code: 'FIELD_TOO_LONG', message: 'Packaging material exceeds 40 characters.', sourceRow: hu.sourceRow, field: 'packagingMaterial' })

    for (const item of hu.stockItems) {
      if (!item.product) details.push({ code: 'MISSING_PRODUCT', message: 'Product is required.', sourceRow: item.sourceRow, field: 'product' })
      else if (!maxLength(item.product, 40)) details.push({ code: 'FIELD_TOO_LONG', message: 'Product exceeds 40 characters.', sourceRow: item.sourceRow, field: 'product' })

      if (!quantityPattern.test(item.quantity)) {
        details.push({ code: 'INVALID_QUANTITY', message: 'Quantity must be a positive decimal string without exponent notation.', sourceRow: item.sourceRow, field: 'quantity' })
      } else {
        const [integer, fractional = ''] = item.quantity.split('.')
        if (integer?.startsWith('0') && integer.length > 1) {
          // Leading zeros are allowed in quantities? Preserve, but not needed to reject.
        }
        if (Number(item.quantity) <= 0) {
          details.push({ code: 'INVALID_QUANTITY', message: 'Quantity must be greater than zero.', sourceRow: item.sourceRow, field: 'quantity' })
        }
        if ((integer?.length ?? 0) > 17 || fractional.length > 14) {
          details.push({ code: 'INVALID_QUANTITY', message: 'Quantity exceeds the 17 integer / 14 fractional digit limit.', sourceRow: item.sourceRow, field: 'quantity' })
        }
      }

      if (item.unit !== 'LB') details.push({ code: 'INVALID_UNIT', message: 'Unit must be LB in the current qualified scope.', sourceRow: item.sourceRow, field: 'unit' })
      if (item.stockCategory !== 'F2') details.push({ code: 'INVALID_STOCK_CATEGORY', message: 'Stock category must be F2 in the current qualified scope.', sourceRow: item.sourceRow, field: 'stockCategory' })
      if (!item.owner || item.owner.length > 10) details.push({ code: 'INVALID_OWNER', message: 'Owner is required and must not exceed 10 characters.', sourceRow: item.sourceRow, field: 'owner' })
      if (item.ownerRole !== 'BP') details.push({ code: 'INVALID_OWNER_ROLE', message: 'Owner role must be BP.', sourceRow: item.sourceRow, field: 'ownerRole' })
      if (!item.entitledParty || item.entitledParty.length > 10) details.push({ code: 'INVALID_ENTITLED_PARTY', message: 'Entitled party is required and must not exceed 10 characters.', sourceRow: item.sourceRow, field: 'entitledParty' })
      if (item.entitledRole !== 'BP') details.push({ code: 'INVALID_ENTITLED_ROLE', message: 'Entitled role must be BP.', sourceRow: item.sourceRow, field: 'entitledRole' })

      if (item.batch && item.batch.length > 10) details.push({ code: 'FIELD_TOO_LONG', message: 'Batch exceeds the expected length.', sourceRow: item.sourceRow, field: 'batch' })
      if (item.goodsReceiptDate) {
        const datePattern = /^\d{4}-\d{2}-\d{2}$/
        if (!datePattern.test(item.goodsReceiptDate)) {
          details.push({ code: 'INVALID_GOODS_RECEIPT_DATE', message: 'Goods receipt date must use YYYY-MM-DD.', sourceRow: item.sourceRow, field: 'goodsReceiptDate' })
        } else {
          const date = new Date(`${item.goodsReceiptDate}T00:00:00Z`)
          if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== item.goodsReceiptDate) {
            details.push({ code: 'INVALID_GOODS_RECEIPT_DATE', message: 'Goods receipt date is not a valid calendar date.', sourceRow: item.sourceRow, field: 'goodsReceiptDate' })
          }
        }
      }
      if (item.goodsReceiptTime) {
        const timeMatch = /^([0-2]\d):([0-5]\d):([0-5]\d)$/.exec(item.goodsReceiptTime)
        if (!timeMatch || Number(timeMatch[1]) > 23) {
          details.push({ code: 'INVALID_GOODS_RECEIPT_TIME', message: 'Goods receipt time must use valid HH:mm:ss (00:00:00 through 23:59:59).', sourceRow: item.sourceRow, field: 'goodsReceiptTime' })
        }
      }
    }
  }

  if (details.length > 0) {
    throw new StockUploadError(400, 'VALIDATION_FAILED', 'The transformed request contains validation errors.', details)
  }
}
