import { randomUUID } from 'node:crypto'
import type { EnvironmentSnapshot } from './context.ts'

export const REPORT_RETENTION_MS = 4 * 60 * 60_000
const MAX_SESSIONS = 128
const MAX_PENDING = 2 * MAX_SESSIONS
interface RecordState {
  report: EnvironmentSnapshot | null
  started: number
  awaitingReplacement: boolean
}

// The Host start precedes the sensor reads. Preserve the age of cached readings
// relative to the browser capture, including GPS fixes older than the lookup.
// Transit and collection time count against TTL, never towards a fresher sample.
function onHostClock(sample: EnvironmentSnapshot, started: number): EnvironmentSnapshot {
  const capture = Date.parse(sample.capturedAt)
  const at = (ms: number) => started - Math.max(0, capture - ms)
  const capturedAt = new Date(started).toISOString()
  function field<T extends { fetchedAt?: string }>(value: T | null | undefined) {
    if (value?.fetchedAt === undefined) return value
    const date = new Date(at(typeof value.fetchedAt === 'string' ? Date.parse(value.fetchedAt) : NaN))
    return { ...value, fetchedAt: Number.isFinite(date.getTime()) ? date.toISOString() : 'invalid' }
  }
  let location = field(sample.location)
  if (location?.provider === 'browser-geolocation' && typeof location.timestamp === 'number') {
    location = { ...location, timestamp: at(location.timestamp) }
  }
  return { ...sample, capturedAt, time: sample.time && { ...sample.time, iso: capturedAt },
    battery: field(sample.battery), weather: field(sample.weather), location }
}

export class SessionReports {
  private readonly rows = new Map<string, RecordState>()
  // Insertion order gives starts a total order, even within one millisecond.
  // A failed/aborted attempt must not displace a valid report.
  private readonly pending = new Map<string, { id: string; started: number }>()
  generation = 0

  private prune(now: number) {
    for (const [id, row] of this.rows) {
      if (now - row.started >= REPORT_RETENTION_MS) this.rows.delete(id)
    }
    for (const [key, ticket] of this.pending) {
      if (now - ticket.started >= REPORT_RETENTION_MS) this.pending.delete(key)
    }
  }

  private put(id: string, row: RecordState) {
    this.rows.delete(id)
    this.rows.set(id, row)
    if (this.rows.size > MAX_SESSIONS) this.rows.delete(this.rows.keys().next().value!)
  }

  begin(id: string): string {
    const started = Date.now()
    this.prune(started)
    const key = randomUUID()
    this.pending.set(key, { id, started })
    if (this.pending.size > MAX_PENDING) this.pending.delete(this.pending.keys().next().value!)
    return key
  }

  private discard(id: string, through?: string) {
    for (const [key, ticket] of this.pending) {
      if (ticket.id === id) this.pending.delete(key)
      if (key === through) break
    }
  }

  changeCollection() {
    this.prune(Date.now())
    this.generation++
    this.pending.clear()
    for (const row of this.rows.values()) {
      row.report = null
      row.awaitingReplacement = true
    }
  }

  get(id: string | undefined) {
    this.prune(Date.now())
    return id === undefined ? undefined : this.rows.get(id)
  }

  accept(id: string, snapshot: EnvironmentSnapshot, captureId: string, check?: (report: EnvironmentSnapshot) => void): boolean {
    this.prune(Date.now())
    const ticket = this.pending.get(captureId)
    if (!ticket || ticket.id !== id || !Number.isFinite(Date.parse(snapshot.capturedAt))) return false
    const report = onHostClock(snapshot, ticket.started)
    check?.(report) // A rendering error must leave the previous report intact.
    this.discard(id, captureId) // Consume this start and invalidate only older ones for this session.
    this.put(id, { report, started: ticket.started, awaitingReplacement: false })
    return true
  }

  clear(id: string) {
    const now = Date.now()
    this.prune(now)
    this.discard(id)
    this.put(id, { report: null, started: now, awaitingReplacement: false })
  }
}

export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value)
}
