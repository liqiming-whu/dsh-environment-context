import test from 'node:test'
import assert from 'node:assert/strict'
import { createCollector } from '../src/client/collector.ts'
import { createObservations } from '../src/client/observations.ts'
import { collectionKey } from '../src/collection-key.ts'

const base = { enabled: true, locale: 'en-US', injectWeather: false, injectDevice: false, injectBattery: false, manualLocation: 'A' }
const flush = () => new Promise(resolve => setImmediate(resolve))
function harness() {
  const timers = new Set(), starts = [], samples = [], writes = [], state = { settings: base, visible: true }
  const collector = createCollector({ settings: () => state.settings, visible: () => state.visible,
    everyMinute(cb) { timers.add(cb); return () => timers.delete(cb) },
    async begin(id) { starts.push(id); return 'ticket-' + starts.length },
    collect(settings, force, signal) { return new Promise(resolve => samples.push({ settings, signal, force, finish: n => resolve({ capturedAt: new Date(n).toISOString() }) })) },
    async publish(id, snapshot, key, signal, captureId) { writes.push({ id, snapshot, key, signal, captureId }) },
    onError(error) { throw error },
  })
  return { collector, starts, samples, timers, writes, state }
}

test('current session owns exactly one scheduler; no writes before config is ready or while ownership is ambiguous', async () => {
  const { collector: c, timers, starts, samples, writes, state } = harness()
  state.settings = undefined
  const leaveA = c.mount('A')
  assert.equal(timers.size, 0)
  assert.equal(samples.length, 0)
  state.settings = base; c.reconcile()
  assert.equal(timers.size, 1)
  c.wake(); for (const tick of timers) tick()
  await flush()
  assert.equal(samples.length, 1)
  const leaveB = c.mount('B')
  assert.equal(c.session(), undefined)
  assert.equal(timers.size, 0)
  assert.equal(samples[0].signal.aborted, true)
  leaveA(); assert.equal(c.session(), 'B')
  const leaveSame = c.mount('B'); leaveSame() // Same-ID remount is not a second collector.
  await flush()
  assert.equal(timers.size, 1)
  assert.equal(samples.length, 2)
  samples[1].finish(2); samples[0].finish(1)
  await flush()
  assert.deepEqual(writes.map(w => [w.id, w.key]), [['B', collectionKey(base)]])
  assert.equal(writes[0].captureId, 'ticket-2')
  leaveB(); assert.equal(timers.size, 0)
  const local = c.refresh(true); samples[2].finish(3)
  assert.ok(await local); assert.equal(writes.length, 1)
  assert.deepEqual(starts, ['A', 'B'], 'local preview never asks the Host for a capture')
  c.dispose()
})

test('a session change during begin cancels the attempt before reading sensors', async () => {
  const { collector: c, starts, samples } = harness()
  const leave = c.mount('A')
  leave()
  c.mount('B')
  await flush()
  assert.deepEqual(starts, ['A', 'B'])
  assert.equal(samples.length, 1)
  c.dispose()
})

test('old manual/automatic samples cannot publish after settings close, reconfigure, hide, disable or dispose', async () => {
  const { collector: c, samples, timers, writes, state } = harness()
  c.mount('active'); await flush()
  const page = new AbortController()
  const oldManual = c.refresh(true, page.signal); await flush(); page.abort() // Closing the settings panel invalidates only its sample.
  c.wake(); await flush(); assert.equal(samples.length, 3, 'closing the panel cannot leave a hung manual sensor blocking the timer')
  samples[1].finish(1); assert.equal(await oldManual, undefined)
  state.settings = { ...base, injectBattery: true }; c.reconcile(); await flush()
  const fresh = samples[3]
  assert.equal(samples[2].signal.aborted, true)
  state.settings = { ...state.settings, showCharging: false }; c.reconcile() // display-only
  assert.equal(samples.length, 4)
  fresh.finish(10); await flush()
  for (const i of [2, 0]) samples[i].finish(i)
  await flush()
  assert.deepEqual(writes.map(w => [w.snapshot.capturedAt, w.key]), [[new Date(10).toISOString(), collectionKey(state.settings)]])
  c.wake(); await flush(); state.visible = false; c.reconcile()
  assert.equal(timers.size, 0); assert.equal(samples[4].signal.aborted, true)
  samples[4].finish(20)
  assert.equal(await c.refresh(true), undefined)
  state.visible = true; c.reconcile(); await flush(); assert.equal(timers.size, 1)
  state.settings = { ...base, enabled: false }; c.reconcile(); samples[5].finish(30)
  assert.equal(timers.size, 0); assert.equal(await c.refresh(true), undefined)
  state.settings = base; c.reconcile(); await flush(); c.dispose(); samples[6].finish(40)
  await flush(); assert.equal(writes.length, 1)
  c.mount('ignored'); c.wake(); assert.equal(timers.size, 0); assert.equal(samples.length, 7)
})

test('never prompt on automatic collection; only explicit Test can request a location, and opt-out stops sensor reads', async t => {
  let prompts = 0, permission = 'prompt', permissionChecks = 0, batteryReads = 0
  const fakeNavigator = { language: 'en-US', permissions: { query: async () => { permissionChecks++; return { state: permission } } },
    geolocation: { getCurrentPosition(_ok, fail) { prompts++; fail({ code: 1 }) } },
    getBattery: async () => { batteryReads++; return { level: 0.75, charging: true } },
  }
  t.mock.getter(globalThis, 'navigator', () => fakeNavigator)
  t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected network') })
  const collect = createObservations(), signal = new AbortController().signal
  const config = { ...base, injectWeather: true, locationMode: 'auto', injectBattery: true, locationRefreshMinutes: 5 }
  const prompt = await collect(config, false, signal)
  assert.match(prompt.errors.location, /not authorized/); assert.equal(prompt.weather, null)
  assert.equal(prompt.battery.percentage, 75); assert.ok(Number.isFinite(Date.parse(prompt.battery.fetchedAt)))
  assert.equal(prompts, 0)
  permission = 'denied'; await collect(config, false, signal); assert.equal(prompts, 0)
  await collect(config, true, signal); assert.equal(prompts, 1); assert.equal(permissionChecks, 2)
  permission = 'granted'; await collect(config, false, signal); assert.equal(prompts, 2)
  delete fakeNavigator.permissions; await collect(config, false, signal); assert.equal(prompts, 2)
  await collect(base, true, signal); assert.equal(prompts, 2); assert.equal(batteryReads, 5)
})
