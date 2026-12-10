export type SourceRow = Record<string, unknown>

export interface StockItem {
  sourceRow: string
  product: string
  quantity: string
  unit: string
  stockCategory: string
  owner: string
  ownerRole: string
  entitledParty: string
  entitledRole: string
  batch?: string
  goodsReceiptDate?: string
  goodsReceiptTime?: string
}

export interface HandlingUnit {
  sourceRow: string
  reference: string
  topReference: string
  parentReference?: string
  huType: string
  storageBin: string
  packagingMaterial: string
  stockItems: StockItem[]
}

export interface StockUploadRequest {
  request: {
    warehouse: string
    requestId?: string
    mode: 'VALIDATE' | 'POST'
    erpPostingMode: 'POST_TO_ERP' | 'EWM_ONLY'
    postingDate: string
    handlingUnits: HandlingUnit[]
  }
}

export interface StockUploadFormInput {
  warehouse: string
  postingDate: string
  doNotPostDataInERP: boolean
}

export interface ValidationDetail {
  code: string
  message: string
  sourceRow?: string
  field?: string
}

export interface ParsingResult {
  sourceRows: SourceRow[]
  sourceFileName: string
  sourceFileType: 'csv' | 'xml' | 'xlsx'
}
