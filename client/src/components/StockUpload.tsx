import { useState, type FormEvent } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { FormField } from './FormField'
import { FileUpload } from './FileUpload'
import { PrimaryButton } from './PrimaryButton'
import {
  createStockUploadFormData,
  parseStockUpload,
  validateStockUpload,
  validateStockUploadInSap,
  uploadStock,
  type ParsedStockUpload,
  type SapValidationResult,
  type UploadResult,
  type ApiValidationDetail,
  ApiRequestError,
} from '../services/api'

interface FormData {
  warehouseNo: string
  postingDate: string
  doNotPostDataInERP: boolean
  selectedFile: File | null
}

interface FormErrors {
  warehouseNo?: string
  postingDate?: string
  selectedFile?: string
}

const initialFormData: FormData = {
  warehouseNo: '',
  postingDate: '',
  doNotPostDataInERP: false,
  selectedFile: null,
}

export function StockUpload() {
  const [formData, setFormData] = useState<FormData>(initialFormData)
  const [errors, setErrors] = useState<FormErrors>({})
  const [successMessage, setSuccessMessage] = useState('')
  const [generalError, setGeneralError] = useState('')
  const [generalErrorDetails, setGeneralErrorDetails] = useState<ApiValidationDetail[]>([])
  const [isProcessing, setIsProcessing] = useState(false)
  const [parsedResult, setParsedResult] = useState<ParsedStockUpload | null>(null)
  const [sapResult, setSapResult] = useState<SapValidationResult | null>(null)
  const [uploadConfirmed, setUploadConfirmed] = useState(false)
  const [uploadResult, setUploadResult] = useState<UploadResult | null>(null)

  const isFormReady =
    formData.warehouseNo.length > 0 &&
    /^\d+$/.test(formData.warehouseNo) &&
    formData.postingDate.length > 0 &&
    formData.selectedFile !== null

  const validateFile = (file: File | null): string | null => {
    if (!file) return 'Select a CSV, XML, or XLSX file.'

    const extension = file.name.split('.').pop()?.toLowerCase()
    const allowedExtensions = ['csv', 'xml', 'xlsx']
    const allowedMimeTypes = new Set([
      'text/csv',
      'application/csv',
      'application/vnd.ms-excel',
      'text/xml',
      'application/xml',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ])

    if (!extension || !allowedExtensions.includes(extension)) {
      return 'Only CSV, XML, and XLSX file formats are supported.'
    }

    if (file.type && !allowedMimeTypes.has(file.type)) {
      return 'The selected file does not have a supported CSV, XML, or XLSX format.'
    }

    return null
  }

  const handleWarehouseChange = (value: string) => {
    const digitsOnly = value.replace(/[^0-9]/g, '')
    setFormData((current) => ({ ...current, warehouseNo: digitsOnly }))
    setSuccessMessage('')
    setGeneralError('')
    setGeneralErrorDetails([])
    setParsedResult(null)
    setSapResult(null)
    setErrors((current) => ({
      ...current,
      warehouseNo: digitsOnly ? undefined : 'Enter a Warehouse No.',
    }))
  }

  const handleFileChange = (file: File | null): string | null => {
    const fileError = validateFile(file)
    setFormData((current) => ({ ...current, selectedFile: fileError ? null : file }))
    setErrors((current) => ({ ...current, selectedFile: fileError ?? undefined }))
    setSuccessMessage('')
    setGeneralError('')
    setGeneralErrorDetails([])
    setParsedResult(null)
    setSapResult(null)
    return fileError
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const nextErrors: FormErrors = {}
    if (!formData.warehouseNo) nextErrors.warehouseNo = 'Enter a Warehouse No.'
    if (!/^\d+$/.test(formData.warehouseNo) && formData.warehouseNo) {
      nextErrors.warehouseNo = 'Warehouse No. accepts numeric characters only.'
    }
    if (!formData.postingDate) nextErrors.postingDate = 'Select a Posting Date.'

    const fileError = validateFile(formData.selectedFile)
    if (fileError) nextErrors.selectedFile = fileError

    setErrors(nextErrors)

    if (Object.keys(nextErrors).length !== 0 || !formData.selectedFile) {
      setSuccessMessage('')
      return
    }

    setIsProcessing(true)
    setGeneralError('')
    setParsedResult(null)
    setSapResult(null)

    try {
      const formDataToSend = createStockUploadFormData(
        formData.warehouseNo,
        formData.postingDate,
        formData.doNotPostDataInERP,
        formData.selectedFile,
      )
      const result = await parseStockUpload(formDataToSend)
      await validateStockUpload(formDataToSend)
      setParsedResult(result)
      setSuccessMessage('The file was parsed and passed local validation. No stock data has been posted.')
    } catch (error) {
      setGeneralError(error instanceof Error ? error.message : 'The file could not be processed.')
      setGeneralErrorDetails(error instanceof ApiRequestError ? error.details : [])
    } finally {
      setIsProcessing(false)
    }
  }

  const handleUpload = async () => {
    if (!formData.selectedFile || !uploadConfirmed) return

    setIsProcessing(true)
    setGeneralError('')
    setUploadResult(null)

    try {
      const formDataToSend = createStockUploadFormData(
        formData.warehouseNo,
        formData.postingDate,
        formData.doNotPostDataInERP,
        formData.selectedFile,
      )
      const result = await uploadStock(formDataToSend, true)
      setUploadResult(result)
      setSuccessMessage('The stock upload request was accepted. Persistence confirmation is pending.')
    } catch (error) {
      setGeneralError(error instanceof Error ? error.message : 'The stock upload could not be submitted.')
      setGeneralErrorDetails(error instanceof ApiRequestError ? error.details : [])
    } finally {
      setIsProcessing(false)
    }
  }

  const handleValidateInSap = async () => {
    if (!formData.selectedFile) return

    setIsProcessing(true)
    setGeneralError('')
    setSapResult(null)

    try {
      const formDataToSend = createStockUploadFormData(
        formData.warehouseNo,
        formData.postingDate,
        formData.doNotPostDataInERP,
        formData.selectedFile,
      )
      await validateStockUpload(formDataToSend)
      const result = await validateStockUploadInSap(formDataToSend)
      setSapResult(result)
      setSuccessMessage('SAP validation completed. No stock data was posted.')
    } catch (error) {
      setGeneralError(error instanceof Error ? error.message : 'SAP validation could not be completed.')
      setGeneralErrorDetails(error instanceof ApiRequestError ? error.details : [])
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <main className="page-content">
      <div className="form-card">
        <form onSubmit={handleSubmit} noValidate>
          <section aria-labelledby="general-information-heading">
            <h2 id="general-information-heading" className="section-title">General Information</h2>

            <div className="fields-grid">
              <FormField
                label="Warehouse No."
                htmlFor="warehouse-no"
                required
                error={errors.warehouseNo}
              >
                <input
                  id="warehouse-no"
                  className="text-input"
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  autoComplete="off"
                  value={formData.warehouseNo}
                  onChange={(event) => handleWarehouseChange(event.target.value)}
                  onPaste={(event) => {
                    event.preventDefault()
                    const pastedText = event.clipboardData.getData('text')
                    handleWarehouseChange(`${formData.warehouseNo}${pastedText}`)
                  }}
                  aria-required="true"
                  aria-invalid={Boolean(errors.warehouseNo)}
                  aria-describedby={errors.warehouseNo ? 'warehouse-no-error' : undefined}
                  placeholder="e.g. 0012"
                />
              </FormField>

              <FormField
                label="Posting Date"
                htmlFor="posting-date"
                required
                error={errors.postingDate}
              >
                <input
                  id="posting-date"
                  className="text-input date-input"
                  type="date"
                  required
                  value={formData.postingDate}
                  onChange={(event) => {
                    setFormData((current) => ({ ...current, postingDate: event.target.value }))
                    setErrors((current) => ({
                      ...current,
                      postingDate: event.target.value ? undefined : 'Select a Posting Date.',
                    }))
                    setSuccessMessage('')
                  }}
                  aria-required="true"
                  aria-invalid={Boolean(errors.postingDate)}
                  aria-describedby={errors.postingDate ? 'posting-date-error' : undefined}
                />
              </FormField>

              <div className="checkbox-row">
                <input
                  id="do-not-post"
                  type="checkbox"
                  checked={formData.doNotPostDataInERP}
                  onChange={(event) => {
                    setFormData((current) => ({
                      ...current,
                      doNotPostDataInERP: event.target.checked,
                    }))
                    setSuccessMessage('')
                    setGeneralError('')
                    setGeneralErrorDetails([])
                  }}
                />
                <label htmlFor="do-not-post">Do Not Post Data in ERP</label>
              </div>
            </div>
          </section>

          <section className="source-section" aria-labelledby="source-heading">
            <h2 id="source-heading" className="section-title section-title--source">Source</h2>
            <FormField
              label="Upload File"
              htmlFor="upload-file"
              required
              error={errors.selectedFile}
            >
              <FileUpload
                file={formData.selectedFile}
                error={errors.selectedFile}
                onFileChange={handleFileChange}
              />
            </FormField>
          </section>

          {generalError && (
            <div className="error-message" role="alert">
              <p>{generalError}</p>
              {generalErrorDetails.length > 0 && (
                <details className="error-details">
                  <summary>Show exact validation errors ({generalErrorDetails.length})</summary>
                  <ul>
                    {generalErrorDetails.map((detail, index) => (
                      <li key={`${detail.code}-${detail.sourceRow ?? 'none'}-${index}`}>
                        <strong>{detail.code}</strong>
                        {detail.sourceRow && <span> · Source row {detail.sourceRow}</span>}
                        {detail.field && <span> · Field {detail.field}</span>}
                        <p>{detail.message}</p>
                        {detail.sapDetails !== undefined && (
                          <pre>{JSON.stringify(detail.sapDetails, null, 2)}</pre>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          )}

          {successMessage && (
            <div className="success-message" role="status">
              <CheckCircle2 size={20} aria-hidden="true" />
              <span>{successMessage}</span>
            </div>
          )}

          {parsedResult && (
            <section className="processing-summary" aria-label="Processing summary">
              <h3>Processing Summary</h3>
              <div className="summary-metrics">
                <div><span>Handling Units</span><strong>{parsedResult.handlingUnitCount}</strong></div>
                <div><span>Stock Rows</span><strong>{parsedResult.preparedRows}</strong></div>
              </div>
              <details>
                <summary>Transformed JSON preview</summary>
                <pre>{JSON.stringify(parsedResult.preview, null, 2)}</pre>
              </details>
            </section>
          )}

          {sapResult && (
            <div className="sap-result" role="status">
              <strong>{sapResult.outcome}</strong>
              <p>Prepared rows: {sapResult.preparedRows}. Persistence confirmed: No.</p>
            </div>
          )}

          {sapResult?.backendValidated && (
            <div className="checkbox-row upload-confirmation">
              <input
                id="upload-confirmed"
                type="checkbox"
                checked={uploadConfirmed}
                onChange={(event) => setUploadConfirmed(event.target.checked)}
              />
              <label htmlFor="upload-confirmed">I confirm this stock upload request</label>
            </div>
          )}

          {uploadResult && (
            <div className="sap-result" role="status">
              <strong>{uploadResult.outcome}</strong>
              <p>Persistence confirmed: No. Reconcile through SAP if the result is uncertain.</p>
            </div>
          )}

          <div className="form-actions">
            <PrimaryButton type="submit" disabled={!isFormReady || isProcessing}>
              {isProcessing ? 'Processing...' : 'Process File'}
            </PrimaryButton>
            {parsedResult && (
              <PrimaryButton
                type="button"
                disabled={isProcessing || sapResult?.backendValidated === true}
                onClick={handleValidateInSap}
              >
                {isProcessing ? 'Validating...' : 'Validate in SAP'}
              </PrimaryButton>
            )}
            {sapResult?.backendValidated && (
              <PrimaryButton
                type="button"
                disabled={isProcessing || !uploadConfirmed}
                onClick={handleUpload}
              >
                {isProcessing ? 'Uploading...' : 'Upload Stock'}
              </PrimaryButton>
            )}
          </div>
        </form>
      </div>
    </main>
  )
}
