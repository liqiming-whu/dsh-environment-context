import { collectionKey } from '../collection-key.ts'
import type { EnvironmentSettings, EnvironmentSnapshot } from '../context.ts'

interface Sources {
  settings(): EnvironmentSettings | undefined
  visible(): boolean
  begin(sessionId: string, key: string, signal: AbortSignal): Promise<string>
  collect(settings: EnvironmentSettings, force: boolean, signal: AbortSignal): Promise<EnvironmentSnapshot>
  publish(sessionId: string, snapshot: EnvironmentSnapshot, key: string, signal: AbortSignal, captureId: string): Promise<void>
  everyMinute(callback: () => void): () => void
  onError(error: unknown): void
}

/** One scheduler per served form, independent of whether its settings page is open.
 * The header lends us a session ID only for the lifetime of its mounted seat. */
export function createCollector(source: Sources) {
  const seats = new Set<{ id: string }>()
  let live = true
  let previous: string | undefined
  let currentJob: AbortController | undefined
  let stopTimer: (() => void) | undefined
  const listeners = new Set<() => void>()
  const visible = () => live && source.visible()
  const session = () => {
    if (!visible()) return undefined
    let active: string | undefined
    for (const seat of seats) {
      // A transition or split view can momentarily render two distinct IDs.
      // Mount order isn't proof of focus; wait until ownership is unambiguous.
      if (active !== undefined && seat.id !== active) return undefined
      active = seat.id
    }
    return active
  }
  const signature = () => {
    const settings = source.settings()
    return JSON.stringify([visible(), session(), settings?.enabled === true && collectionKey(settings)])
  }
  const cancel = () => { currentJob?.abort(); currentJob = undefined }

  async function refresh(force = false, owner?: AbortSignal): Promise<EnvironmentSnapshot | undefined> {
    const settings = source.settings(), id = session()
    if (!settings?.enabled || !visible() || (!id && !force) || owner?.aborted) return
    if (currentJob && !force) return // Session mount, focus and timer can coincide.
    cancel()
    const identity = signature(), job = new AbortController()
    currentJob = job
    const abort = () => {
      job.abort()
      // A sensor which ignores cancellation must not block subsequent heartbeats.
      if (currentJob === job) currentJob = undefined
    }
    owner?.addEventListener('abort', abort, { once: true })
    const valid = () => !job.signal.aborted && live && signature() === identity
    try {
      const key = collectionKey(settings)
      const captureId = id ? await source.begin(id, key, job.signal) : undefined
      if (!valid()) return
      const snapshot = await source.collect(settings, force, job.signal)
      if (!valid()) return
      if (id && captureId) await source.publish(id, snapshot, key, job.signal, captureId)
      return valid() ? snapshot : undefined
    } catch (error) {
      if (valid()) throw error
    } finally {
      owner?.removeEventListener('abort', abort)
      if (currentJob === job) currentJob = undefined
    }
  }
  const wake = () => { void refresh().catch(source.onError) }
  function reconcile() {
    if (!live || signature() === previous) return
    previous = signature()
    cancel(); stopTimer?.(); stopTimer = undefined
    if (session() && source.settings()?.enabled) {
      stopTimer = source.everyMinute(wake)
      wake()
    }
    for (const listener of listeners) listener()
  }
  return {
    session, reconcile, wake, refresh,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } },
    mount(id: string) {
      if (!live || typeof id !== 'string' || !id.trim()) return () => {}
      const token = { id }
      seats.add(token); reconcile()
      return () => { if (seats.delete(token)) reconcile() }
    },
    dispose() {
      live = false; seats.clear(); cancel(); stopTimer?.(); stopTimer = undefined; listeners.clear()
    },
  }
}
export type Collector = ReturnType<typeof createCollector>
