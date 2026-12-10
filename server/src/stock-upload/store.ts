import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, chmodSync } from 'node:fs'
import path from 'node:path'
import { StockUploadError } from './errors.js'
import type { StockUploadRequest } from './types.js'

interface ReceiptKey { principal: string; requestId: string; target: string; hash: string }
interface Receipt extends ReceiptKey { validatedAt: number }
export class SubmissionStore {
  private db: DatabaseSync
  constructor(filename: string) {
    if (filename !== ':memory:') mkdirSync(path.dirname(path.resolve(filename)), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(filename)
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;')
    this.db.exec('CREATE TABLE IF NOT EXISTS receipts (principal TEXT, requestId TEXT, target TEXT, hash TEXT, validatedAt INTEGER, PRIMARY KEY(principal,requestId)); CREATE TABLE IF NOT EXISTS submissions (requestId TEXT PRIMARY KEY, principal TEXT, target TEXT, hash TEXT, payload TEXT, state TEXT, result TEXT, createdAt INTEGER);')
    if (filename !== ':memory:' && process.platform !== 'win32') chmodSync(filename, 0o600)
  }
  saveReceipt(receipt: Receipt): void {
    this.db.prepare('INSERT INTO receipts VALUES (?,?,?,?,?) ON CONFLICT(principal,requestId) DO UPDATE SET target=excluded.target,hash=excluded.hash,validatedAt=excluded.validatedAt')
      .run(receipt.principal, receipt.requestId, receipt.target, receipt.hash, receipt.validatedAt)
  }
  assertReceipt(key: ReceiptKey, maxAge: number, now = Date.now()): void {
    const r = this.db.prepare('SELECT * FROM receipts WHERE principal=? AND requestId=?').get(key.principal, key.requestId)
    if (!r || r.target !== key.target || r.hash !== key.hash || Number(r.validatedAt) > now || now - Number(r.validatedAt) >= maxAge) {
      throw new StockUploadError(409, 'SAP_VALIDATION_REQUIRED', 'SAP validation expired or the user, UUID, destination or payload changed. Validate again.')
    }
  }
  claim(key: ReceiptKey, payload: StockUploadRequest, maxAge: number): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      if (this.db.prepare('SELECT requestId FROM submissions WHERE requestId=?').get(key.requestId)) {
        throw new StockUploadError(409, 'RECONCILE_EXISTING_REQUEST', 'This UUID already has an attempt. Read its outcome; do not retry.', [], key.requestId, true)
      }
      this.assertReceipt(key, maxAge)
      this.db.prepare('INSERT INTO submissions VALUES (?,?,?,?,?,?,?,?)').run(key.requestId, key.principal, key.target, key.hash, JSON.stringify(payload), 'RESERVED_NO_RETRY', null, Date.now())
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  lookup(id: string, principal: string): { target: string; payload: StockUploadRequest; state: string } {
    const row = this.db.prepare('SELECT * FROM submissions WHERE requestId=? AND principal=?').get(id, principal)
    if (!row) throw new StockUploadError(404, 'UPLOAD_NOT_VISIBLE', 'No attempt is visible for this user. This does not authorize retry.')
    return { target: String(row.target), payload: JSON.parse(String(row.payload)) as StockUploadRequest, state: String(row.state) }
  }
  finish(id: string, state: string, result: unknown): void {
    this.db.prepare('UPDATE submissions SET state=?,result=? WHERE requestId=?').run(state, JSON.stringify(result), id)
  }
  close(): void { this.db.close() }
}
const stores = new Map<string, SubmissionStore>()
export function getStore(filename: string): SubmissionStore {
  let store = stores.get(filename)
  if (!store) { store = new SubmissionStore(filename); stores.set(filename, store) }
  return store
}
