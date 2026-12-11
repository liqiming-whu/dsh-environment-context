import assert from 'node:assert/strict'
import test from 'node:test'
import { Config, readSettings, formatEnvironment } from '../lib/index.js'

const config = { ...readSettings(Config({})), locale: 'en-US', locationRefreshMinutes: 10, weatherRefreshMinutes: 30 }
const t = Date.parse('2026-12-11T04:54:15Z')
const iso = offset => new Date(t + offset).toISOString()
const snap = { capturedAt: iso(0), time: { timeZone: 'Asia/Shanghai' }, location: { label: 'A' }, weather: { condition: 'Cloudy', temperature: 10 }, battery: { percentage: 93, charging: false } }
const render = (offset, s = snap, c = config) => formatEnvironment(s, c, new Date(t + offset))

test('uses per-field deadlines, suppresses expired values and renders current time', () => {
  const almost = render(3*60_000 - 1)
  assert.match(almost, /Battery: 93%/)
  const boundary = render(3*60_000)
  assert.match(boundary, /Battery: unavailable/)
  assert.doesNotMatch(boundary, /Charging:|93%/)
  assert.match(boundary, /Weather: Cloudy/)
  const old = render(282*60_000)
  assert.match(old, /Local time:/)
  for (const field of ['Battery', 'Location', 'Weather']) assert.ok(old.includes(`${field}: unavailable`))
  assert.ok(old.includes(snap.capturedAt))
  assert.doesNotMatch(old, /Cloudy|Temperature:|Location: A|93%/)
})

test('a fresh POST does not revive expired cached weather or an old GPS fix', () => {
  const at = 31*60_000
  const text = render(at, { ...snap, capturedAt: iso(at), weather: { ...snap.weather, fetchedAt: iso(0) }, location: { label: 'Downtown', provider: 'browser-geolocation', timestamp: t, fetchedAt: iso(at) } })
  assert.doesNotMatch(text, /Downtown|Cloudy|10°C/)
  assert.match(text, /Battery: 93%/)
  assert.match(render(0, { ...snap, weather: { ...snap.weather, stale: true } }), /using stale cache/)
  assert.doesNotMatch(render(at, snap, { ...config, injectWeather: false, injectBattery: false }), /Data status|Location:|Battery:|Weather:/)
})

test('invalid field timestamps are not current and invalid browser zones do not break assembly', () => {
  const text = render(0, { ...snap, time: { timeZone: 'unknown' }, battery: { ...snap.battery, fetchedAt: 'unknown' } })
  assert.match(text, /Local time:/)
  assert.match(text, /Battery: unavailable/)
  assert.doesNotMatch(text, /Time zone: unknown|93%/)
})
