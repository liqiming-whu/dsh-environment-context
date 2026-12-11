import type { IncomingMessage, ServerResponse } from 'node:http'
import { reply } from './http-reply.ts'
import type { SystemReading } from './system.ts'

const SUCCESS_TTL_MS = 15 * 60_000
const FAILURE_TTL_MS = 30_000

/** One Host device and at most one pending read per plugin instance. Never used for browser observations. */
export function systemHandler(read: () => Promise<SystemReading>) {
  let cached: { result: Promise<SystemReading>; expires: number } | undefined
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== 'GET') return reply(res, 405, { ok: false, error: 'method not allowed' })
    if (!cached || Date.now() >= cached.expires) {
      // Publish the pending promise before the read begins. TTL starts on completion,
      // and even a read slower than the TTL cannot cause a second process to start.
      const result = Promise.resolve().then(read)
      const row = cached = { result, expires: Infinity }
      result.then(value => {
        row.expires = Date.now() + (Object.keys(value.errors).length ? FAILURE_TTL_MS : SUCCESS_TTL_MS)
      }, () => { row.expires = Date.now() + FAILURE_TTL_MS })
    }
    try {
      const result = await cached.result
      return reply(res, 200, { ok: true, ...result })
    } catch {
      return reply(res, 503, { ok: false, error: 'host device read failed' })
    }
  }
}
