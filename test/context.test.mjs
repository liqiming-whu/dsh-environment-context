import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import vm from 'node:vm'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import { collectionKey } from '../src/collection-key.ts'
import { REPORT_RETENTION_MS, SessionReports } from '../src/session-reports.ts'
import { systemHandler } from '../src/system-route.ts'
import { Context } from '@deepseek-ai/cordis'
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot'
import { SessionDataService } from '@deepseek-ai/dsh-session-data'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { SystemPrompt, joinContextSections, renderContextSections, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import z from '@deepseek-ai/schemastery'
import { apply, Config, readSettings, SETTINGS_NAMESPACE, classifyEnvironmentLanguage, formatEnvironment, sanitizeInline, validateSnapshot } from '../lib/index.js'

const settingsKeys = ['enabled', 'locale', 'injectTime', 'injectTimezone', 'injectWeekday', 'injectWeather', 'showLocation', 'showCondition', 'showTemperature', 'showFeelsLike', 'showHumidity', 'showWind', 'weatherProvider', 'locationMode', 'reverseGeocodingProvider', 'manualLocation', 'weatherRefreshMinutes', 'locationRefreshMinutes', 'injectBattery', 'showCharging', 'injectDevice', 'showDeviceName', 'showDeviceModel', 'showDevicePlatform', 'customDeviceName']
const expectedDefaults = { enabled: true, locale: 'zh-CN', injectTime: true, injectTimezone: true, injectWeekday: true, injectWeather: true, showLocation: true, showCondition: true, showTemperature: true, showFeelsLike: true, showHumidity: true, showWind: true, weatherProvider: 'auto', locationMode: 'manual', reverseGeocodingProvider: 'auto', manualLocation: '武汉', weatherRefreshMinutes: 30, locationRefreshMinutes: 10, injectBattery: true, showCharging: true, injectDevice: true, showDeviceName: true, showDeviceModel: true, showDevicePlatform: true, customDeviceName: '' }
const s = { ...expectedDefaults, customDeviceName: '我的电脑' }

assert.equal(sanitizeInline('<x>\n model'), 'x model')
assert.equal(validateSnapshot({ capturedAt: 'bad' }), null)
assert.equal(classifyEnvironmentLanguage('zh-CN'), 'zh')
assert.equal(classifyEnvironmentLanguage('zh-TW'), 'zh')
assert.equal(classifyEnvironmentLanguage('zh_CN'), 'zh')
assert.equal(classifyEnvironmentLanguage('zhx'), 'zh')
assert.equal(classifyEnvironmentLanguage('cmn-CN'), 'en')
assert.equal(classifyEnvironmentLanguage('not_a_locale'), 'en')
assert.equal(classifyEnvironmentLanguage(''), undefined)

const text = formatEnvironment({ capturedAt: '2026-08-18T13:00:00Z', locale: 'zh-Hant', time: { timeZone: 'Asia/Shanghai' }, location: { label: '武汉 / 湖北 / 中国' }, weather: { condition: '晴', temperature: 30, feelsLike: 35, humidity: 80, windSpeed: 8, windDirection: '北' }, battery: { percentage: 100, charging: true }, device: { platform: 'Windows' } }, s, new Date('2026-08-18T13:00:00Z'))
for (const part of ['【现实环境信息】', '地点：武汉 / 湖北 / 中国', '天气：晴', '温度：30°C（体感：35°C）', '湿度：80%', '电量：100%', '设备名称：我的电脑']) assert.ok(text.includes(part), `Chinese prompt missing ${part}`)
const english = formatEnvironment({ capturedAt: '2026-08-18T13:00:00Z', locale: 'fr-FR', time: { timeZone: 'Europe/Paris' }, location: { label: 'Paris / Île-de-France / France' }, weather: { condition: 'Clear sky', temperature: 24, feelsLike: 25, humidity: 45, windSpeed: 12, windDirection: 'NW' }, battery: { percentage: 80, charging: false }, device: { name: 'WORKSTATION', model: 'Example Model', platform: 'Windows 11' } }, { ...s, customDeviceName: '' }, new Date('2026-08-18T13:00:00Z'))
for (const part of ['[Current environment]', 'Local time:', 'Time zone: Europe/Paris', 'Weekday: Tuesday', 'Location: Paris / Île-de-France / France', 'Weather: Clear sky', 'Temperature: 24°C (feels like 25°C)', 'Humidity: 45%', 'Wind: 12 km/h NW', 'Battery: 80%', 'Charging: no', 'Name: WORKSTATION']) assert.ok(english.includes(part), `English prompt missing ${part}`)
assert.ok(!english.includes('【现实环境信息】'), 'non-Chinese browser locale must not use Chinese injection')

// --- DSH compatibility and settings -----------------------------------------
const packageJson = JSON.parse(await fs.readFile(new URL('../package.json', import.meta.url), 'utf8'))
assert.equal(packageJson.engines.dsh, '>=0.3.0-rc.1 <0.4.0-0')
// DSH includes prereleases in range checks. In particular, <0.4.0 alone would admit 0.4.0 alphas.
for (const version of ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0', '0.3.1']) {
  assert.equal(evaluatePluginCompatibility(packageJson, {}, version), undefined, version)
}
for (const version of ['0.2.2-rc.5', '0.3.0-alpha.1', '0.4.0-alpha.1', '0.4.0']) {
  assert.deepEqual(evaluatePluginCompatibility(packageJson, {}, version)?.requirements,
    { 'engines.dsh': packageJson.engines.dsh }, version)
}
for (const [name, range] of Object.entries(packageJson.peerDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(range, packageJson.engines.dsh, name)
}
for (const [name, version] of Object.entries(packageJson.devDependencies)) {
  if (name.startsWith('@deepseek-ai/dsh-')) assert.equal(version, '0.3.0-rc.2', name)
}
assert.equal(SETTINGS_NAMESPACE, 'environment-context')
assert.deepEqual(Object.keys(expectedDefaults).sort(), [...settingsKeys].sort())
assert.deepEqual(readSettings(Config({})), expectedDefaults)

// Every user setting is editable live; placement stays ordinary configuration.
assert.deepEqual(Object.keys(Config.dict).filter(key => Config.dict[key].meta.volatile).sort(), [...settingsKeys].sort())
assert.ok(!Config.dict.sectionOrder.meta.volatile, 'sectionOrder must stay plain configuration')
assert.ok(!('sectionOrder' in expectedDefaults), 'placement is not a user setting')

// The Host projects volatile fields into a serialized form schema and the
// browser decodes the namespace value against it; a value the wire format
// cannot carry would leave the whole settings page read-only with defaults on
// screen. Reproduce the real projection here so such a field fails this test.
const settingsSchemaUrl = new URL('types/schema.js', import.meta.resolve('@deepseek-ai/dsh-settings'))
assert.ok(settingsSchemaUrl.pathname.endsWith('/lib/types/schema.js'), settingsSchemaUrl.href)
const { volatileForm, projectForm, plainConfig } = await import(settingsSchemaUrl.href)
const form = volatileForm(Config)
assert.deepEqual(Object.keys(form.dict).sort(), [...settingsKeys].sort())
assert.equal(form.dict.sectionOrder, undefined)
const projected = projectForm(form, plainConfig(Config({})))
const decoded = new z(JSON.parse(JSON.stringify(form.toJSON())))
assert.deepEqual(decoded(projected), expectedDefaults)
assert.deepEqual(decoded(projectForm(form, plainConfig(Config({ manualLocation: '宜昌', weatherProvider: 'wttr.in', weatherRefreshMinutes: 45 })))), { ...expectedDefaults, manualLocation: '宜昌', weatherProvider: 'wttr.in', weatherRefreshMinutes: 45 })

// --- removed 0.1-era APIs ---------------------------------------------------
const host = await fs.readFile(new URL('../src/index.ts', import.meta.url), 'utf8')
const clientSource = await fs.readFile(new URL('../src/client/index.tsx', import.meta.url), 'utf8')
for (const forbidden of ['installSettingsSection', 'settingsNamespace(', 'settingsScope']) {
  assert.ok(!host.includes(forbidden), `host still uses ${forbidden}`)
}
for (const forbidden of ['settingsScope', 'dsh-client-runtime', 'dsh-client-web-react']) {
  assert.ok(!clientSource.includes(forbidden), `client still uses ${forbidden}`)
}
assert.ok(host.includes('entry.enabled.get()'), 'host must read volatile fields per assembly')
assert.ok(host.includes('interpolate:false'), 'the injected section must not interpolate snapshot text')
assert.ok(clientSource.includes("ctx.configForms.get<EnvironmentSettings>('environment-context')"))
assert.ok(clientSource.includes('whileServed'))
assert.deepEqual(packageJson.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-settings', '@deepseek-ai/dsh-client-ui-renderer'])

// --- the real settings service and the real Loader entry path ---------------
// A saved volatile setting must reach the NEXT request on the same Context: no
// reinstall, no plugin restart, no new conversation, no second section.
// The Loader, the Entry and its volatile commit are the real ones: the entry is
// created through `ctx.loader` and each save calls the real `entry.update()`,
// which is what makes `Entry._commitVolatile` write the new value into the
// RUNNING fiber's reference without restarting it. Only the profile/YAML
// persistence layer is stubbed (`configEditor.edit`), because it needs a real
// profile directory and a root Include entry.
const SettingsForms = (await import('@deepseek-ai/dsh-settings')).default
const Loader = (await import('@deepseek-ai/cordis-plugin-loader')).default
const home = await fs.mkdtemp(join(tmpdir(), 'environment-context-'))
const ctx = new Context()
// RC1's prompt service registers projections. Assembly must not open any session logs.
class TestSessionData extends SessionDataService {
  async createData() { throw new Error('Unexpected session creation') }
  async open() { throw new Error('Unexpected session read') }
}
await ctx.plugin(TestSessionData).await()
await ctx.plugin(SessionProjectionRegistry).await()
await ctx.plugin(SystemPrompt, { includeHarnessIdentity: false }).await()
const routes = new Map()
ctx.provide('webServer', { register: route => { routes.set(route.path, route.handler); return () => routes.delete(route.path) } })
ctx.provide('subprocess', { spawn: () => { throw new Error('subprocess must not be used during assembly') } })
ctx.provide('profileContext', { home, name: 'test-profile', dir: home, installAnchor: home })
await ctx.plugin(Loader)
let pluginApplies = 0
const pluginName = 'environment-context'
ctx.loader.builtins[pluginName] = {
  name: pluginName,
  Config,
  inject: ['systemPrompt', 'webServer', 'subprocess'],
  apply: (pluginCtx, config) => { pluginApplies += 1; return apply(pluginCtx, config) },
}
const volatileCommits = []
await ctx.loader.create({ id: pluginName, name: `cordis:${pluginName}`, config: { manualLocation: '武汉', customDeviceName: '{{leak}}' } })
await ctx.loader.await()
const entry = ctx.loader.resolve(pluginName)
entry.fiber.ctx.on('loader/volatile-update', paths => volatileCommits.push(paths))
assert.equal(pluginApplies, 1)
ctx.provide('configEditor', {
  documentPath: join(home, 'cordis.patch.yml'),
  entries: () => [...ctx.loader.entries()],
  configuration: () => [...ctx.loader.entries()].map(row => ({ entry: row, inherited: {}, override: {} })),
  async edit(target, change) {
    const next = change(structuredClone(target.options.config ?? {}), {})
    await target.update({ config: next }, false, true)
  },
})
await ctx.plugin(SettingsForms)
const fiber = entry.fiber

const assemble = async () => {
  const assembly = await ctx.systemPrompt.assemble()
  assert.ok(
    !assembly.sections.some(section => section.name === 'environment-context'),
    'environment facts must not be a system-prompt section any more',
  )
  const registered = assembly.contexts.filter(context => context.name === 'environment-context')
  assert.ok(registered.length <= 1, 'the plugin must not register the context twice')
  const rendered = renderContextSections(assembly).filter(context => context.name === 'environment-context')
  return { assembly, registered: registered[0], injected: rendered[0] }
}

let { assembly, registered: raw, injected } = await assemble()
assert.ok(raw, 'the environment-context runtime context must be registered')
assert.ok(injected, 'the environment-context runtime context must render a snapshot')
assert.ok(injected.text.includes('【现实环境信息】'))
assert.ok(injected.text.includes('设备名称：{{leak}}'), 'snapshot text must stay literal')
assert.ok(joinContextSections(renderContextSections(assembly)).includes('{{leak}}'), 'snapshot text must not be read as prompt variables')
assert.ok(!renderPrompt(assembly).includes('【现实环境信息】'), 'environment facts must stay out of the system prompt')
assert.equal(ctx.settings.describe().find(row => row.ns === 'environment-context').autoGenerate, false, 'the plugin owns its page policy')

// A saved value changes the next assembly: language and rendered device name.
await ctx.settings.update('environment-context', { customDeviceName: '办公室主机', locale: 'en-US' })
;({ injected } = await assemble())
assert.ok(injected.text.startsWith('[Current environment]'), 'a saved locale must take effect on the next assembly')
assert.ok(injected.text.includes('Name: 办公室主机'), 'a saved device name must take effect on the next assembly')
assert.ok(!injected.text.includes('{{leak}}'))
assert.equal(ctx.settings.describe().find(row => row.ns === 'environment-context').value.customDeviceName, '办公室主机')
assert.equal(fiber.effectiveConfig.customDeviceName.get(), '办公室主机', 'the live reference itself must carry the new value')
assert.equal(pluginApplies, 1, 'a volatile-only change must not restart the plugin')
assert.ok(volatileCommits.some(paths => paths.map(path => path.join('.')).includes('customDeviceName')), 'the Loader must report the volatile commit it performed')

// The enable toggle empties the context without touching the registration.
await ctx.settings.update('environment-context', { enabled: false })
;({ injected } = await assemble())
assert.ok(!injected, 'disabling must render nothing into the runtime snapshot')
await ctx.settings.update('environment-context', { enabled: true, customDeviceName: '我的电脑', locale: 'zh-CN' })
;({ injected } = await assemble())
assert.ok(injected.text.startsWith('【现实环境信息】'), 'switching back must take effect on the next assembly')
assert.ok(injected.text.includes('设备名称：我的电脑'))

// Execution-turn identity is the Host's stable scope + AbortSignal. Exercise the
// real assembly AND admission refresh, rather than just the cache helper.
const RealDate = globalThis.Date
let clock = RealDate.now() + 1_000
const iso = (ms = clock) => new RealDate(ms).toISOString()
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [clock])) }
  static now() { return clock }
}
try {
  // Every visible browser polls the same /system handler. Exercise the actual HTTP
  // handler with a delayed device reader (no platform dependency or real CIM calls).
  {
    let reads = 0, gate = Promise.withResolvers()
    const makeHandler = () => systemHandler(() => { reads++; return gate.promise })
    const handler = makeHandler()
    const get = async (route = handler, method = 'GET') => {
      let body
      const res = { setHeader() {}, end(text) { body = JSON.parse(text) } }
      await route({ method }, res)
      return { status: res.statusCode, body }
    }
    const sample = errors => ({ device: { name: 'Test Host', model: 'M', platform: 'P', architecture: 'x64' }, errors })
    assert.equal((await get(handler, 'POST')).status, 405)
    const parallel = [get(), get(), get()]
    await Promise.resolve()
    assert.equal(reads, 1, 'concurrent GETs share one in-flight Host read')
    gate.resolve(sample({}))
    const answers = await Promise.all(parallel)
    assert.ok(answers.every(answer => answer.status === 200 && answer.body.device.name === 'Test Host'))
    clock += 15 * 60_000 - 1
    await get()
    assert.equal(reads, 1)
    clock += 1
    gate = Promise.withResolvers()
    gate.resolve(sample({ device: 'CIM unavailable' }))
    assert.equal((await get()).body.errors.device, 'CIM unavailable')
    assert.equal(reads, 2, 'success cache expires after fifteen minutes')
    clock += 29_999
    await get()
    assert.equal(reads, 2, 'a degraded device result gets a short backoff')
    clock += 1
    gate = Promise.withResolvers()
    const rejected = get()
    gate.reject(new Error('device lookup failed'))
    assert.equal((await rejected).status, 503)
    assert.equal((await get()).status, 503)
    assert.equal(reads, 3)
    clock += 30_000
    gate = Promise.withResolvers()
    gate.resolve(sample({}))
    assert.equal((await get()).status, 200)
    assert.equal(reads, 4, 'failed read is retried after thirty seconds')
    await get(makeHandler())
    assert.equal(reads, 5, 'a new plugin instance starts with an independent device cache')
  }
  // Real Host passes the Agent as scope. Its public id equals the SessionId.
  const agentScope = id => ({ id, session: { id } })
  const scopeA = agentScope('session-A'), scopeB = agentScope('session-B')
  const fresh = scope => ({ scope, signal: new AbortController().signal })
  const firstTurn = fresh(scopeA)
  const envText = value => renderContextSections(value).find(row => row.name === 'environment-context')?.text ?? ''
  const text = async identity => envText(await ctx.systemPrompt.assemble(identity))
  const request = async (method, id, body, expected = 200) => {
    const url = '/api/environment-context/snapshot' + (id === undefined ? '' : `?sessionId=${encodeURIComponent(id)}`)
    const req = Object.assign(Readable.from([JSON.stringify(body ?? {})]), { method, url })
    let result
    const res = { setHeader() {}, end(value) { result = JSON.parse(value) } }
    await routes.get('/api/environment-context/snapshot')(req, res)
    assert.equal(res.statusCode, expected, `${method} ${url}: ${JSON.stringify(result)}`)
    return result
  }
  const report = (marker, at = clock, key = collectionKey(readSettings(fiber.effectiveConfig))) => ({
    capturedAt: iso(at), collectionKey: key, locale: 'zh-CN', location: { label: marker },
    weather: { condition: marker }, battery: { percentage: 12, charging: false },
  })
  const capture = async (id, marker, skew = 0) => {
    const key = collectionKey(readSettings(fiber.effectiveConfig))
    const { captureId } = await request('POST', id, { begin: true, collectionKey: key })
    assert.equal(typeof captureId, 'string')
    return { ...report(marker, clock + skew, key), captureId }
  }
  const publish = async (id, marker, skew) => request('POST', id, await capture(id, marker, skew))
  const first = await ctx.systemPrompt.assemble(firstTurn)
  const original = envText(first)
  clock += 61_000
  await request('POST', scopeA.id, report('legacy'), 400)
  assert.equal((await publish(scopeA.id, 'A-first', 30_000)).accepted, true)
  assert.equal(await text(firstTurn), original, 'ordinary report must not invalidate a running turn that began before the first sample')
  assert.equal(envText(ctx.systemPrompt.refreshContext(first, firstTurn)), original)
  assert.ok((await request('GET', scopeA.id)).prompt.includes('A-first'))
  const secondTurn = fresh(scopeA)
  assert.ok((await text(secondTurn)).includes('A-first'))
  await publish(scopeB.id, 'B-only')
  const b = await text({ scope: scopeB, signal: secondTurn.signal })
  assert.ok(b.includes('B-only') && !b.includes('A-first'), 'shared signal is not a shared report source')
  assert.ok((await text({ scope: scopeA })).includes('A-first'), 'identified no-signal preview stays live')
  assert.ok(!(await text({ signal: secondTurn.signal })).includes('A-first'), 'unknown scope does not borrow a browser')
  assert.ok(!(await text(fresh({ id: scopeA.id }))).includes('A-first'), 'an unrelated scope with a coincidentally matching id is not an Agent')
  assert.equal((await request('GET')).snapshot, null)
  await request('POST', undefined, report('unscoped'), 400)
  await request('DELETE', undefined, undefined, 400)
  const delayed = await capture(scopeA.id, 'out-of-order', 30_000)
  assert.equal((await request('POST', scopeB.id, delayed)).accepted, false)
  clock += 10_000
  assert.equal((await publish(scopeA.id, 'newer')).accepted, true)
  assert.equal((await request('POST', scopeA.id, delayed)).accepted, false)
  assert.ok((await request('GET', scopeA.id)).prompt.includes('newer'))
  assert.ok((await text(secondTurn)).includes('A-first'))

  const oldCity = await capture(scopeA.id, 'old-city-late', 30_000)
  await ctx.settings.update('environment-context', { manualLocation: 'London' })
  const switched = await text(secondTurn)
  assert.ok(!switched.includes('A-first') && !switched.includes('newer'), 'new configuration must not render the old city')
  assert.equal((await request('GET', scopeA.id)).snapshot, null)
  await request('POST', scopeA.id, oldCity, 409)
  await request('POST', scopeA.id, { begin: true, collectionKey: oldCity.collectionKey }, 409)
  clock += 5_000
  assert.equal((await publish(scopeA.id, 'London-first', -30_000)).accepted, true)
  const matched = envText(ctx.systemPrompt.refreshContext(await ctx.systemPrompt.assemble(secondTurn), secondTurn))
  assert.ok(matched.includes('London-first'), 'first matching report fills pending sample in same turn')
  clock += 1_000
  await publish(scopeA.id, 'London-periodic')
  assert.equal(await text(secondTurn), matched, 'further ordinary reports wait until next turn')
  const stillValid = await capture(scopeA.id, 'display-only')
  await ctx.settings.update('environment-context', { customDeviceName: 'same-turn-setting' })
  assert.equal((await request('POST', scopeA.id, stillValid)).accepted, true)
  const reformatted = await text(secondTurn)
  assert.ok(reformatted.includes('same-turn-setting'), 'render-only settings are immediately visible')
  const beforeClear = await capture(scopeA.id, 'delayed-before-delete', 30_000)
  await request('DELETE', scopeA.id)
  assert.equal(await text(secondTurn), reformatted, 'ordinary DELETE must not withdraw a frozen sample')
  assert.ok(!(await text(fresh(scopeA))).includes('display-only'))
  assert.equal((await request('POST', scopeA.id, beforeClear)).accepted, false)
  clock += 1_000
  assert.equal((await publish(scopeA.id, 'before-disable', -30_000)).accepted, true)
  const beforeDisable = await capture(scopeA.id, 'before-disable', 30_000)
  clock += 1_000
  await ctx.settings.update('environment-context', { enabled: false })
  assert.equal(envText(ctx.systemPrompt.refreshContext(first, firstTurn)), '')
  assert.equal((await request('GET', scopeA.id)).snapshot, null)
  await request('POST', scopeA.id, beforeDisable, 409)
  await ctx.settings.update('environment-context', { enabled: true })
  assert.equal((await request('POST', scopeA.id, beforeDisable)).accepted, false, 're-enable cannot resurrect an earlier report')
  assert.ok(!(await text(secondTurn)).includes('before-disable'))
  clock += 1_000
  await publish(scopeA.id, 'after-enable')
  assert.ok((await text(secondTurn)).includes('after-enable'))
  // Two setting saves without an intervening request still clear old data.
  await ctx.settings.update('environment-context', { enabled: false })
  await ctx.settings.update('environment-context', { enabled: true })
  assert.equal((await request('GET', scopeA.id)).snapshot, null)
  clock += 1_000
  await publish(scopeB.id, 'expire-me', 30_000)
  const capturedAt = iso(), agingTurn = fresh(scopeB), beforeExpiry = await text(agingTurn)
  clock += 31 * 60_000
  const diagnostic = await request('GET', scopeB.id)
  for (const field of ['battery', 'weather', 'location']) {
    assert.equal(diagnostic.snapshot[field].stale, true, `${field} must be marked stale without another POST`)
    assert.equal(diagnostic.snapshot[field].expired, true)
    assert.equal(diagnostic.snapshot[field].fetchedAt, capturedAt)
  }
  assert.equal(diagnostic.snapshot.battery.percentage, 12, 'raw value remains available only for diagnostics')
  assert.ok(!diagnostic.prompt.includes('expire-me') && !diagnostic.prompt.includes('12%'), 'preview prompt omits expired values')
  assert.equal(await text(agingTurn), beforeExpiry, 'diagnostic read must not withdraw frozen same-turn text')
  assert.ok(!(await text(fresh(scopeB))).includes('expire-me'))
  const tooOld = await capture(scopeB.id, 'too-old', 30_000)
  clock += REPORT_RETENTION_MS
  assert.equal((await request('GET', scopeB.id)).snapshot, null, 'expire retained browser data without new writes')
  assert.equal((await request('POST', scopeB.id, tooOld)).accepted, false)
  const previous = await capture(scopeA.id, 'previous instance', 30_000)
  const store = new SessionReports()
  assert.equal(store.get(scopeA.id), undefined)
  assert.equal(store.accept(scopeA.id, previous, previous.captureId), false, 'new Host will not replay browser captures from the old instance')
  clock += 1_000
  for (let n = 0; n < 129; ++n) store.accept(String(n), report(`cap-${n}`), store.begin(String(n)))
  assert.equal(store.get('0'), undefined, 'new sessions cannot grow retained state without bound')
  assert.ok(store.get('128')?.report)
  assert.equal(pluginApplies, 1, 'turn caching and source changes require no plugin restart')
} finally {
  globalThis.Date = RealDate
}

// Placement is ordinary configuration, not a user setting.
await assert.rejects(ctx.settings.update('environment-context', { sectionOrder: 99 }), /is not volatile/)
await assert.rejects(ctx.settings.update('missing-entry', { enabled: false }), /No configurable plugin entry/)

await fiber.dispose()
assert.ok(!(await ctx.systemPrompt.assemble()).contexts.some(context => context.name === 'environment-context'))
await ctx.fiber.dispose()
await fs.rm(home, { recursive: true, force: true })

// --- the shipped browser bundle --------------------------------------------
const bundle = await fs.readFile(new URL('../lib/client.cjs', import.meta.url), 'utf8')
const clientTypes = await fs.readFile(new URL('../lib/client.d.cts', import.meta.url), 'utf8')
assert.doesNotMatch(clientTypes, /__ModuleLoader__|return module\.exports/, 'the factory wrapper belongs only in JavaScript')
for (const part of ['open-meteo', 'met-norway', 'wttr.in', 'nominatim', 'bigdatacloud', 'photon', 'settings.section', '立即测试并强制刷新', 'Test now and force refresh', 'Environment Context', 'Weather provider', 'Auto (Open-Meteo', 'navigator.language']) assert.ok(bundle.includes(part), `bundle missing ${part}`)
assert.ok(!bundle.includes('注入位置'), 'obsolete placement setting remains')

// Drive the actual registrations in the built bundle, without network or OS sensors.
let loaded, headerCleanup, watchDisposer, configChanged
const require = createRequire(import.meta.url), events = new EventTarget(), docEvents = new EventTarget()
Object.assign(events, { __ModuleLoader__: { load: d => { loaded = d } },
  setInterval(cb, ms) { assert.equal(ms, 60_000); timers.add(cb); return cb }, clearInterval(cb) { timers.delete(cb) } })
Object.assign(docEvents, { visibilityState: 'visible' })
const calls = [], timers = new Set(), flushClient = () => new Promise(resolve => setImmediate(resolve))
vm.runInNewContext(bundle, {
  window: events, document: docEvents, navigator: { language: 'zh-CN', languages: ['zh-CN'] }, TextEncoder, AbortController, AbortSignal, console,
  fetch: async (url, init) => {
    calls.push({ url, init })
    const data = JSON.parse(init.body).begin ? { captureId: 'ticket-' + calls.length } : { accepted: true }
    return { ok: true, json: async () => data }
  },
})
assert.equal(loaded.id, 'dsh-environment-context')
const client = loaded.factory(id => {
  assert.ok(id === 'react' || id.startsWith('react/'), `cross-plugin runtime import: ${id}`)
  if (id === 'react') return { ...require(id), useLayoutEffect: setup => { headerCleanup = setup() } }
  return require(id)
})
assert.deepEqual(Array.from(client.inject), ['slots', 'configForms'])
assert.deepEqual(Object.keys(client.defaults).sort(), [...settingsKeys].sort())
assert.deepEqual({ ...client.defaults }, expectedDefaults)
const testConfig = { ...expectedDefaults, injectWeather: false, injectBattery: false, injectDevice: false }
const scope = { getSnapshot: () => ({ status: 'ready', value: testConfig }), subscribe: f => { configChanged = f; return () => { configChanged = null } } }
const registrations = new Map()
const fakeCtx = {
  effect: setup => { watchDisposer = setup() },
  configForms: {
    get(entryId) { assert.equal(entryId, 'environment-context'); return scope },
    whileServed(entries, register) {
      assert.deepEqual(Array.from(entries), ['environment-context'])
      return register(new Set(entries))
    },
  },
  slots: {
    inject(slot, register) { assert.ok(['settings.section', 'conversation.session.header.actions'].includes(slot)); return register() },
    register(options, Component) { registrations.set(options.name, [options, Component]); return () => registrations.delete(options.name) },
  },
}
client.apply(fakeCtx)
const [registered] = registrations.get('settings.section')
assert.equal(registered.id, 'environment-context')
assert.equal(registered.order, 35)
assert.equal(registered.label(), '环境上下文')
assert.equal(registered.inject().scope, scope)
assert.equal(timers.size, 0)
assert.equal(calls.length, 0, 'loading the plugin must not sample before a session is known')
const [, Header] = registrations.get('conversation.session.header.actions')
Header({ sessionId: 'session A&x' }) // Do not mount the settings panel at all.
await flushClient()
assert.equal(timers.size, 1)
assert.equal(calls.length, 2)
assert.equal(calls[0].url, '/api/environment-context/snapshot?sessionId=session%20A%26x')
assert.equal(calls[0].init.method, 'POST')
assert.deepEqual(JSON.parse(calls[0].init.body), { begin: true, collectionKey: collectionKey(testConfig) })
assert.equal(calls[1].url, calls[0].url)
assert.equal(JSON.parse(calls[1].init.body).captureId, 'ticket-1')
assert.equal(JSON.parse(calls[1].init.body).collectionKey, collectionKey(testConfig))
for (const cb of timers) cb()
await flushClient()
assert.equal(calls.length, 4, 'one periodic publish without the settings page')
assert.equal(JSON.parse(calls[3].init.body).captureId, 'ticket-3')
events.dispatchEvent(new Event('pagehide'))
assert.equal(timers.size, 0)
events.dispatchEvent(new Event('focus'))
await flushClient(); assert.equal(calls.length, 4)
events.dispatchEvent(new Event('pageshow'))
await flushClient(); assert.equal(calls.length, 6)
testConfig.enabled = false; configChanged()
assert.equal(timers.size, 0)
events.dispatchEvent(new Event('focus'))
await flushClient(); assert.equal(calls.length, 6, 'disabled client made a request')
headerCleanup(); watchDisposer()
assert.equal(registrations.size, 0); assert.equal(configChanged, null)
events.dispatchEvent(new Event('pageshow'))
await flushClient(); assert.equal(calls.length, 6, 'disposed client made a request')
assert.equal(packageJson.exports['./package.json'], './package.json')
const readme = await fs.readFile(new URL('../README.md', import.meta.url), 'utf8'), readmeEn = await fs.readFile(new URL('../README_EN.md', import.meta.url), 'utf8'), patch = await fs.readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
for (const doc of [readme, readmeEn]) { assert.ok(doc.includes('Microsoft Windows 11')); assert.ok(!doc.includes('MECHREVO')); assert.ok(!doc.includes('YAOSHI')) }
assert.ok(patch.includes('weatherProvider: auto'))
console.log('DSH settings, prompt injection, and client bundle tests passed')
