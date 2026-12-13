import type { IncomingMessage } from 'node:http'
import { reply } from './http-reply.ts'
import { systemHandler } from './system-route.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'
import '@deepseek-ai/dsh-system-prompt'; import '@deepseek-ai/dsh-host-webserver'
import z from '@deepseek-ai/schemastery'
import '@deepseek-ai/dsh-settings'
import { annotateSnapshotAge, formatEnvironment, validateSnapshot, type EnvironmentSettings } from './context.ts'
import { collectionKey } from './collection-key.ts'
import { SessionReports, validSessionId } from './session-reports.ts'
import { readSystemEnvironment } from './system.ts'
import { createTurnTextCache } from './turn-text.ts'
export { classifyEnvironmentLanguage, formatEnvironment, sanitizeInline, validateSnapshot } from './context.ts'
export const name='environment-context'; export const inject=['systemPrompt','webServer','subprocess']
// DSH 0.2 addresses settings by the profile entry id; there is no separate settings namespace.
export const SETTINGS_NAMESPACE='environment-context'
export const Config=z.object({
  enabled:z.boolean().default(true).volatile(),locale:z.string().default('zh-CN').volatile(),injectTime:z.boolean().default(true).volatile(),injectTimezone:z.boolean().default(true).volatile(),injectWeekday:z.boolean().default(true).volatile(),
  injectWeather:z.boolean().default(true).volatile(),showLocation:z.boolean().default(true).volatile(),showCondition:z.boolean().default(true).volatile(),showTemperature:z.boolean().default(true).volatile(),showFeelsLike:z.boolean().default(true).volatile(),showHumidity:z.boolean().default(true).volatile(),showWind:z.boolean().default(true).volatile(),
  weatherProvider:z.union(['auto','open-meteo','met-norway','wttr.in']).default('auto').volatile(),locationMode:z.union(['manual','auto']).default('manual').volatile(),reverseGeocodingProvider:z.union(['auto','nominatim','bigdatacloud','photon']).default('auto').volatile(),manualLocation:z.string().default('武汉').volatile(),weatherRefreshMinutes:z.number().min(5).max(180).default(30).volatile(),locationRefreshMinutes:z.number().min(5).max(60).default(10).volatile(),
  injectBattery:z.boolean().default(true).volatile(),showCharging:z.boolean().default(true).volatile(),injectDevice:z.boolean().default(true).volatile(),showDeviceName:z.boolean().default(true).volatile(),showDeviceModel:z.boolean().default(true).volatile(),showDevicePlatform:z.boolean().default(true).volatile(),customDeviceName:z.string().default('').volatile(),
  // Placement stays ordinary configuration: it is not an editable user setting.
  sectionOrder:z.number().default(20)
})
export type Config=ReturnType<typeof Config>
/** Read the live user settings. Volatile fields are read per assembly, never snapshotted. */
export function readSettings(entry:Config):EnvironmentSettings{return{
  enabled:entry.enabled.get(),locale:entry.locale.get(),injectTime:entry.injectTime.get(),injectTimezone:entry.injectTimezone.get(),injectWeekday:entry.injectWeekday.get(),
  injectWeather:entry.injectWeather.get(),showLocation:entry.showLocation.get(),showCondition:entry.showCondition.get(),showTemperature:entry.showTemperature.get(),showFeelsLike:entry.showFeelsLike.get(),showHumidity:entry.showHumidity.get(),showWind:entry.showWind.get(),
  weatherProvider:entry.weatherProvider.get(),locationMode:entry.locationMode.get(),reverseGeocodingProvider:entry.reverseGeocodingProvider.get(),manualLocation:entry.manualLocation.get(),weatherRefreshMinutes:entry.weatherRefreshMinutes.get(),locationRefreshMinutes:entry.locationRefreshMinutes.get(),
  injectBattery:entry.injectBattery.get(),showCharging:entry.showCharging.get(),injectDevice:entry.injectDevice.get(),showDeviceName:entry.showDeviceName.get(),showDeviceModel:entry.showDeviceModel.get(),showDevicePlatform:entry.showDevicePlatform.get(),customDeviceName:entry.customDeviceName.get()
}}
const MAX_BODY = 64 * 1024
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk)
    if ((size += bytes.length) > MAX_BODY) throw new Error('payload too large')
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
}

// DSH's assembleContextFor(agent, signal) sets scope to the public Agent;
// Agent.id is its SessionId. No ambient foreground tab, parent, or global fallback.
function assemblySessionId({ scope }: AssembleContext) {
  if (!scope || !('session' in scope) || !('id' in scope)) return undefined
  const session = scope.session
  return session !== null && typeof session === 'object' && 'id' in session && validSessionId(session.id) && session.id === scope.id ? session.id : undefined
}

export function apply(ctx: Context, entry: Config) {
  const reports = new SessionReports()
  const sourceOf = (settings: EnvironmentSettings) => JSON.stringify([settings.enabled, collectionKey(settings)])
  let source = sourceOf(readSettings(entry))
  const current = () => {
    const settings = readSettings(entry)
    const next = sourceOf(settings)
    if (next !== source) {
      source = next
      reports.changeCollection()
    }
    return settings
  }
  // Observe e.g. disable/re-enable even if no assembly was requested in between.
  ctx.on('loader/volatile-update', current)
  ctx.inject(['settings'], child => { child.effect(() => child.settings.configure({ auto: false }, ctx.fiber)) })
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/api/environment-context/system', handler: systemHandler(() => readSystemEnvironment(ctx)) }))
  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: '/api/environment-context/snapshot', handler: async (req, res) => {
    const config = current()
    const ids = new URL(req.url ?? '/', 'http://localhost').searchParams.getAll('sessionId')
    if (ids.length > 1 || (ids.length === 1 && !validSessionId(ids[0]))) return reply(res, 400, { ok: false, error: 'invalid sessionId' })
    const id = ids[0]
    if (req.method === 'GET') {
      const snapshot = reports.get(id)?.report ?? null
      const diagnostic = snapshot === null ? null : annotateSnapshotAge(snapshot, config)
      return reply(res, 200, { ok: true, snapshot: diagnostic, prompt: formatEnvironment(snapshot, config), config })
    }
    if (req.method !== 'POST' && req.method !== 'DELETE') return reply(res, 405, { ok: false, error: 'method not allowed' })
    if (id === undefined) return reply(res, 400, { ok: false, error: 'sessionId required' })
    if (req.method === 'DELETE') {
      reports.clear(id)
      return reply(res, 200, { ok: true })
    }
    const generation = reports.generation
    try {
      const body = await readJson(req)
      if (!body || typeof body !== 'object' || !('collectionKey' in body) || typeof body.collectionKey !== 'string') return reply(res, 400, { ok: false, error: 'invalid report' })
      const settings = current() // Settings may have changed while receiving the body.
      if (!settings.enabled || generation !== reports.generation || body.collectionKey !== collectionKey(settings)) return reply(res, 409, { ok: false, error: 'collection settings changed' })
      if ('begin' in body && body.begin === true && !('capturedAt' in body)) {
        return reply(res, 200, { ok: true, captureId: reports.begin(id) })
      }
      if (!('captureId' in body) || typeof body.captureId !== 'string') return reply(res, 400, { ok: false, error: 'captureId required; reload client' })
      const { captureId, ...sample } = body
      const value = validateSnapshot(sample)
      if (!value) return reply(res, 400, { ok: false, error: 'invalid report' })
      let prompt: string | undefined
      const accepted = reports.accept(id, value, captureId, report => { prompt = formatEnvironment(report, settings) })
      return reply(res, 200, { ok: true, accepted, prompt: prompt ?? formatEnvironment(reports.get(id)?.report ?? null, settings) })
    } catch (error) {
      return reply(res, 400, { ok: false, error: String(error) })
    }
  } }))
  const turnText = createTurnTextCache()
  ctx.effect(() => ctx.systemPrompt.context({ name: 'environment-context', order: entry.sectionOrder, interpolate:false, text: (assembly: AssembleContext) => {
    const settings = current()
    const row = reports.get(assemblySessionId(assembly))
    const snapshot = row?.report ?? null
    return turnText(assembly, JSON.stringify(settings), reports.generation, row?.awaitingReplacement === true, snapshot !== null, () => formatEnvironment(snapshot, settings))
  } }))
}
