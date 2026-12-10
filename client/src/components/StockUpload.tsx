import { useEffect, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2 } from 'lucide-react'
import { FormField } from './FormField'
import { FileUpload } from './FileUpload'
import { PrimaryButton } from './PrimaryButton'
import {
  setAccessToken, getSessionPolicy, createStockUploadFormData, parseStockUpload, validateStockUpload,
  validateStockUploadInSap, uploadStock, readOutcome, ApiRequestError,
  type ParsedStockUpload, type SapValidationResult, type UploadResult, type SessionPolicy,
} from '../services/api'

const ATTEMPT_KEY = 'initial-stock-upload-pending-request'
export function StockUpload() {
  const [warehouse, setWarehouse] = useState('')
  const [postingDate, setPostingDate] = useState('')
  const [ewmOnly, setEwmOnly] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [token, setToken] = useState('')
  const [policy, setPolicy] = useState<SessionPolicy | null>(null)
  const [requestId, setRequestId] = useState(() => localStorage.getItem(ATTEMPT_KEY) ?? crypto.randomUUID())
  const [attempted, setAttempted] = useState(() => !!localStorage.getItem(ATTEMPT_KEY))
  const [parsed, setParsed] = useState<ParsedStockUpload | null>(null)
  const [sap, setSap] = useState<SapValidationResult | null>(null)
  const [result, setResult] = useState<UploadResult | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [clock, setClock] = useState(() => Date.now())
  const inFlight = useRef(false)
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const ready = !!policy && !!warehouse && !!postingDate && !!file
  const fresh = !!sap && sap.requestId === requestId && sap.backendValidated && sap.outcome === 'VALIDATED_NOT_POSTED' && sap.validationExpiresAt > clock
  function invalidate() { setParsed(null); setSap(null); setConfirmed(false); setMessage(''); setError('') }
  function input(): FormData {
    if (!file) throw new Error('Select a file.')
    return createStockUploadFormData(warehouse, postingDate, ewmOnly, file, requestId)
  }
  async function run(task: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true; setBusy(true); setError(''); setMessage('')
    try { await task() } catch (e) {
      setError(e instanceof Error ? e.message : 'The request failed.')
      if (e instanceof ApiRequestError && e.details.length) setError(e.message + ' ' + e.details.map(d => [d.code, d.sourceRow ? 'Row ' + d.sourceRow : '', d.message].filter(Boolean).join(': ')).join(' | '))
      if (e instanceof ApiRequestError && ['SAP_VALIDATION_REQUIRED', 'INVALID_ACCESS_TOKEN', 'AUTHENTICATION_REQUIRED'].includes(e.code)) { setSap(null); setConfirmed(false) }
    } finally { inFlight.current = false; setBusy(false) }
  }
  const processFile = (event: FormEvent) => {
    event.preventDefault()
    void run(async () => {
      invalidate()
      const form = input()
      const preview = await parseStockUpload(form)
      await validateStockUpload(form)
      setParsed(preview)
      setMessage('Local validation passed. SAP validation is still required. No stock uploaded.')
    })
  }
  function changeFile(next: File | null): string | null {
    invalidate()
    if (next && !/\.(xlsx|csv|xml)$/i.test(next.name)) { setFile(null); return 'Select an XLSX, CSV or XML file.' }
    if (next && next.size > (policy?.maxUploadSizeBytes ?? 10 * 1024 * 1024)) { setFile(null); return 'File exceeds the server upload limit.' }
    setFile(next); return null
  }
  function sendUpload() {
    if (!fresh || !confirmed || !policy?.canPost || !policy.postingEnabled || ewmOnly || attempted) return
    void run(async () => {
      // Persist the attempt UUID before dispatch; do not generate a replacement after uncertainty.
      localStorage.setItem(ATTEMPT_KEY, requestId)
      setAttempted(true)
      const posted = await uploadStock(input(), true)
      if (!posted.success || posted.outcome !== 'POSTED' || posted.persistenceConfirmed !== true || posted.commitPending !== false || posted.requestId !== requestId || !posted.createdHandlingUnits?.length) {
        throw new Error('Outcome uncertain. Do not retry. Ask the API owner to reconcile this request UUID.')
      }
      setResult(posted); setConfirmed(false)
      setMessage('Stock created in EWM. ERP completion requires independent verification.')
    })
  }
  const locked = busy || attempted
  return (
    <main className="page-content"><div className="form-card">
      <section aria-labelledby="access-heading">
        <h2 id="access-heading" className="section-title">Authorized access</h2>
        <FormField label="User access token" htmlFor="user-token">
          <input id="user-token" className="text-input" type="password" autoComplete="off" value={token}
            placeholder="Use your signed-in user token, never a client secret"
            disabled={busy} onChange={e => { setToken(e.target.value); setAccessToken(''); setPolicy(null); invalidate() }} />
        </FormField>
        <PrimaryButton disabled={busy || !token} onClick={() => { void run(async () => {
          setAccessToken(token); setPolicy(null); invalidate()
          const session = await getSessionPolicy(); setPolicy(session)
          setMessage(session.canPost && session.postingEnabled ? 'Authorized posting window is available. Validate the file first.' : 'Connected for validation. Actual posting requires posting access and an approved posting window.')
        }) }}>Connect</PrimaryButton>
        <p>Access tokens stay in memory. Integrate your platform login through setAccessToken; never store an OAuth client secret in the UI.</p>
      </section>
      <form onSubmit={processFile} noValidate>
        <section aria-labelledby="general-information-heading">
          <h2 id="general-information-heading" className="section-title">General Information</h2>
          <div className="fields-grid">
            <FormField label="Warehouse No." htmlFor="warehouse-no" required>
              <input id="warehouse-no" className="text-input" type="text" inputMode="numeric" autoComplete="off"
                value={warehouse} disabled={locked} onChange={e => { setWarehouse(e.target.value); invalidate() }} placeholder="Warehouse number" />
            </FormField>
            <FormField label="Posting Date" htmlFor="posting-date" required>
              <input id="posting-date" className="text-input date-input" type="date" value={postingDate} disabled={locked}
                onChange={e => { setPostingDate(e.target.value); invalidate() }} />
            </FormField>
            <div className="checkbox-row">
              <input id="do-not-post" type="checkbox" checked={ewmOnly} disabled={locked} onChange={e => { setEwmOnly(e.target.checked); invalidate() }} />
              <label htmlFor="do-not-post">Do Not Post Data in ERP (validation only)</label>
            </div>
          </div>
          <p>Unchecked: POST_TO_ERP (live verified). Checked: EWM_ONLY is not qualified for actual posting.</p>
        </section>
        <section className="source-section" aria-labelledby="source-heading">
          <h2 id="source-heading" className="section-title section-title--source">Source</h2>
          <fieldset disabled={locked} style={{ border: 0, padding: 0, margin: 0 }}>
            <FormField label="Upload File" htmlFor="upload-file" required><FileUpload file={file} onFileChange={changeFile} /></FormField>
          </fieldset>
          <p>One request UUID for validation and upload: <code>{requestId}</code></p>
        </section>
        {error && <div className="error-message" role="alert">{error}</div>}
        {message && <div className="success-message" role="status"><CheckCircle2 size={20} aria-hidden="true" /><span>{message}</span></div>}
        {parsed && <section className="processing-summary" aria-label="Processing summary">
          <h3>Processing Summary</h3><div className="summary-metrics">
            <div><span>Handling Units</span><strong>{parsed.handlingUnitCount}</strong></div>
            <div><span>Stock Rows</span><strong>{parsed.preparedRows}</strong></div>
          </div><details><summary>Transformed JSON preview</summary><pre>{JSON.stringify(parsed.preview, null, 2)}</pre></details>
        </section>}
        {sap && <div className="sap-result" role="status">
          <strong>{fresh ? 'SAP validation passed. No stock created.' : 'SAP validation expired. Validate again.'}</strong>
          <p>Stock rows: {sap.preparedRows}. Persistence confirmed: No.</p>
          {sap.messages?.map((m, i) => <p key={i}>{m.row ? 'Row ' + m.row + ': ' : ''}{m.message}</p>)}
        </div>}
        {fresh && !attempted && <div className="checkbox-row upload-confirmation">
          <input id="upload-confirmed" type="checkbox" checked={confirmed} disabled={busy || !policy?.canPost || !policy.postingEnabled || ewmOnly} onChange={e => setConfirmed(e.target.checked)} />
          <label htmlFor="upload-confirmed">I confirm this authorized stock upload will create stock</label>
        </div>}
        {attempted && !result && <div className="error-message" role="alert">
          An upload attempt is recorded. Do not resubmit or create a new UUID. Read its outcome and ask the API owner to reconcile EWM and ERP.
        </div>}
        {result && <div className="sap-result" role="status">
          <strong>EWM persistence confirmed: Yes</strong><p>ERP completion: independently verify; not confirmed by this response.</p>
          {result.createdHandlingUnits.map(hu => <p key={hu.huGuid}>Created HU: {hu.handlingUnit}</p>)}
          {result.stockItems?.map((s, i) => <p key={i}>{s.product}: {s.quantity} {s.unit} in {s.storageBin}</p>)}
          <details><summary>Actual CAP response</summary><pre>{JSON.stringify(result, null, 2)}</pre></details>
        </div>}
        <div className="form-actions">
          <PrimaryButton type="submit" disabled={!ready || locked}>Validate File Locally</PrimaryButton>
          {parsed && <PrimaryButton disabled={locked} onClick={() => { void run(async () => {
            setSap(null); setConfirmed(false)
            const validated = await validateStockUploadInSap(input())
            if (validated.success !== true || validated.backendValidated !== true || validated.persistenceConfirmed !== false || validated.outcome !== 'VALIDATED_NOT_POSTED' || validated.requestId !== requestId) throw new Error('SAP validation was not confirmed.')
            setSap(validated); setClock(Date.now()); setMessage('SAP validation passed. No stock uploaded.')
          }) }}>Validate in SAP</PrimaryButton>}
          {sap && <PrimaryButton disabled={busy || attempted || !fresh || !confirmed || !policy?.canPost || !policy.postingEnabled || ewmOnly} onClick={sendUpload}>Start Stock Upload</PrimaryButton>}
          {attempted && <PrimaryButton disabled={busy || !policy} onClick={() => { void run(async () => {
            const reconciled = await readOutcome(requestId)
            if (reconciled.persistenceConfirmed !== true || reconciled.outcome !== 'POSTED' || reconciled.requestId !== requestId) throw new Error('Outcome remains unconfirmed. Do not retry.')
            setResult(reconciled); setMessage('EWM persistence confirmed by readback. ERP requires independent verification.')
          }) }}>Read Upload Outcome</PrimaryButton>}
          {result && <PrimaryButton disabled={busy} onClick={() => {
            localStorage.removeItem(ATTEMPT_KEY); setAttempted(false); setResult(null); setRequestId(crypto.randomUUID()); invalidate(); setFile(null)
          }}>Prepare a Different Authorized Upload</PrimaryButton>}
        </div>
      </form>
    </div></main>
  )
}
