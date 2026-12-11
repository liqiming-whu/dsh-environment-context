import type { EnvironmentSnapshot } from './context.ts'

// A report describes the browser viewing ONE explicitly named session. Tabs viewing
// the same session share the newest sample (capture time, not request completion).
export const REPORT_RETENTION_MS = 4 * 60 * 60_000
const MAX_FUTURE_SKEW_MS = 60_000
const MAX_SESSIONS = 128
interface RecordState {
  report: EnvironmentSnapshot | null
  captured: number
  received: number
  awaitingReplacement: boolean
}

/** Bound host-lifetime state, including watermarks retained after an explicit clear. */
export class SessionReports {
  private readonly rows = new Map<string, RecordState>()
  generation = 0
  private notBefore = Date.now() // A fresh Host never replays a pre-activation capture.

  private prune(now: number) {
    for (const [id, row] of this.rows) {
      if (now - row.received >= REPORT_RETENTION_MS) this.rows.delete(id)
    }
  }

  private put(id: string, row: RecordState) {
    this.rows.delete(id)
    this.rows.set(id, row)
    if (this.rows.size > MAX_SESSIONS) this.rows.delete(this.rows.keys().next().value!)
  }

  changeCollection() {
    const now = Date.now()
    this.prune(now)
    this.generation++
    this.notBefore = now
    for (const row of this.rows.values()) {
      row.report = null
      row.captured = -Infinity
      row.awaitingReplacement = true
    }
  }

  get(id: string | undefined) {
    this.prune(Date.now())
    return id === undefined ? undefined : this.rows.get(id)
  }

  accept(id: string, snapshot: EnvironmentSnapshot): boolean {
    const now = Date.now(), captured = Date.parse(snapshot.capturedAt)
    this.prune(now)
    if (!Number.isFinite(captured) || captured <= this.notBefore || now - captured >= REPORT_RETENTION_MS || captured > now + MAX_FUTURE_SKEW_MS) return false
    if (captured <= (this.rows.get(id)?.captured ?? -Infinity)) return false
    this.put(id, { report: snapshot, captured, received: now, awaitingReplacement: false })
    return true
  }

  clear(id: string) {
    const now = Date.now()
    this.prune(now)
    // A slow POST that began before DELETE must not resurrect the removed sample.
    this.put(id, { report: null, captured: Math.max(now, this.rows.get(id)?.captured ?? -Infinity), received: now, awaitingReplacement: false })
  }
}

export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}
