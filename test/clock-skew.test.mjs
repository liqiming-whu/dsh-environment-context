import test from 'node:test'
import assert from 'node:assert/strict'
import { createObservations } from '../src/client/observations.ts'
import { SessionReports } from '../src/session-reports.ts'
import { annotateSnapshotAge, formatEnvironment } from '../src/context.ts'

const epoch = Date.parse('2026-12-11T01:00:00Z')
const iso = offset => new Date(epoch + offset).toISOString()
const settings = { enabled: true, locale: 'en-US', injectBattery: true, injectWeather: true,
  showLocation: true, showCondition: true, locationRefreshMinutes: 10, weatherRefreshMinutes: 30 }

// Run the real browser timestamp producers under a separate wall clock. Only
// Host calls see Host time. Holding a post allows arbitrary network reordering.
function clocks(t) {
  t.mock.timers.enable({ apis: ['Date'], now: epoch - 60_000 })
  t.mock.getter(globalThis, 'navigator', () => ({ language: 'en-US',
    getBattery: async () => ({ level: 0.73, charging: false }) }))
  const store = new SessionReports()
  const host = ms => t.mock.timers.setTime(epoch + ms)
  const collect = createObservations()
  async function capture(ms, skew, id = 'A') {
    host(ms)
    const ticket = store.begin(id)
    host(ms + skew)
    const sample = await collect({ injectBattery: true }, false, new AbortController().signal)
    host(ms)
    assert.equal(sample.capturedAt, iso(ms + skew))
    return { sample, post: (target = store) => target.accept(id, sample, ticket) }
  }
  host(0)
  return { store, capture, host }
}

test('slow clock five seconds after a settings change, even when settings switch back', async t => {
  const { store, capture } = clocks(t)
  const old = await capture(0, 30_000)
  store.changeCollection()
  store.changeCollection()
  assert.equal(old.post(), false)
  assert.equal((await capture(5_000, -30_000)).post(), true)
  assert.equal(store.get('A').report.capturedAt, iso(5_000))
})

test('fast clock cannot block an accurate device or overwrite a newer slow device', async t => {
  const { store, capture, host } = clocks(t)
  assert.equal((await capture(0, 30_000)).post(), true)
  assert.equal((await capture(10_000, 0)).post(), true)
  const delayed = await capture(11_000, 30_000)
  const slow = await capture(12_000, -30_000)
  assert.equal(slow.post(), true)
  host(90_000)
  assert.equal(delayed.post(), false)
  assert.equal(slow.post(), false, 'one use per capture')
  assert.equal(store.get('A').report.capturedAt, iso(12_000))
})

test('clear invalidates pending starts for only one session, restart invalidates all', async t => {
  const { store, capture } = clocks(t)
  const a = await capture(0, 30_000), b = await capture(0, 30_000, 'B')
  store.clear('A')
  assert.equal(a.post(), false)
  assert.equal(b.post(), true)
  assert.equal((await capture(0, -30_000)).post(), true)
  const previous = await capture(0, 30_000)
  const restarted = new SessionReports()
  assert.equal(previous.post(restarted), false)
  assert.equal(restarted.accept('A', { capturedAt: iso(-30_000) }, restarted.begin('A')), true)
})

test('same-ms starts are ordered, independent of completion, failed attempts and other sessions', t => {
  t.mock.timers.enable({ apis: ['Date'], now: epoch })
  const store = new SessionReports(), sample = { capturedAt: iso(0) }
  const first = store.begin('A'), b = store.begin('B'), second = store.begin('A')
  assert.equal(store.accept('B', sample, first), false)
  assert.equal(store.accept('A', sample, first), true)
  assert.equal(store.accept('A', sample, second), true)
  assert.equal(store.accept('B', sample, b), true)
  const older = store.begin('A'), newer = store.begin('A')
  store.begin('A') // This attempt never finishes.
  assert.equal(store.accept('A', sample, newer), true)
  assert.equal(store.accept('A', sample, older), false)
})

test('invalid samples and excess pending starts leave stored reports intact', () => {
  const store = new SessionReports(), sample = { capturedAt: iso(0) }
  assert.equal(store.accept('A', sample, store.begin('A')), true)
  const first = store.begin('B')
  assert.equal(store.accept('B', { capturedAt: 'bad' }, first), false)
  const pending = Array.from({ length: 256 }, () => store.begin('B'))
  assert.equal(store.accept('B', sample, first), false)
  assert.equal(store.accept('B', sample, pending[0]), true)
  assert.ok(store.get('A').report)
})

for (const skew of [-30_000, 30_000]) {
  test(`field TTLs include POST delay and age of cached weather and GPS (skew ${skew} ms)`, async t => {
    const { store, capture, host } = clocks(t)
    const { sample, post } = await capture(0, skew)
    sample.location = { provider: 'browser-geolocation', label: 'Here', fetchedAt: iso(skew),
      timestamp: epoch + skew - 4 * 60_000 }
    sample.weather = { condition: 'Clear', fetchedAt: iso(skew - 20 * 60_000) }
    host(45_000)
    assert.equal(post(), true)
    const saved = store.get('A').report
    assert.equal(saved.time.iso, iso(0))
    assert.equal(saved.time.timeZone, sample.time.timeZone)
    assert.equal(sample.weather.fetchedAt, iso(skew - 20 * 60_000), 'leave browser cache untouched')
    for (const [name, minutes, value] of [
      ['battery', 3, 'Battery: 73%'], ['location', 6, 'Location: Here'], ['weather', 10, 'Weather: Clear'],
    ]) {
      host(minutes * 60_000 - 1)
      assert.ok(formatEnvironment(saved, settings).includes(value))
      assert.equal(annotateSnapshotAge(saved, settings)[name].expired, false)
      host(minutes * 60_000)
      assert.ok(!formatEnvironment(saved, settings).includes(value))
      assert.equal(annotateSnapshotAge(saved, settings)[name].expired, true)
    }
    const fresh = await capture(10 * 60_000, skew)
    fresh.sample.weather = sample.weather
    fresh.sample.location = sample.location
    fresh.sample.battery.fetchedAt = 'invalid'
    assert.equal(fresh.post(), true)
    assert.doesNotMatch(formatEnvironment(store.get('A').report, settings), /Clear|Here|73%/)
  })
}
