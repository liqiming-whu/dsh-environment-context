import React, { useLayoutEffect, useMemo, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { createCollector, type Collector } from './collector.ts'
import { createObservations, isChinese, localText } from './observations.ts'
import { Preview, snapshotUrl } from './Preview.tsx'
import type { EnvironmentSettings } from '../context.ts'

export const defaults: EnvironmentSettings = {
  enabled: true,
  locale: 'zh-CN',
  injectTime: true,
  injectTimezone: true,
  injectWeekday: true,
  injectWeather: true,
  showLocation: true,
  showCondition: true,
  showTemperature: true,
  showFeelsLike: true,
  showHumidity: true,
  showWind: true,
  weatherProvider: 'auto',
  locationMode: 'manual',
  reverseGeocodingProvider: 'auto',
  manualLocation: '武汉',
  weatherRefreshMinutes: 30,
  locationRefreshMinutes: 10,
  injectBattery: true,
  showCharging: true,
  injectDevice: true,
  showDeviceName: true,
  showDeviceModel: true,
  showDevicePlatform: true,
  customDeviceName: '',
}

const box: React.CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: 8,
  border: '1px solid var(--dsw-alias-border-l2,#ccc)',
  borderRadius: 10,
  padding: 12,
}
const row: React.CSSProperties = { display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }

function Section({ scope, collector }: { scope: ConfigForm<EnvironmentSettings>; collector: Collector }) {
  const subscribe = useMemo(() => scope.subscribe.bind(scope), [scope])
  const getSnapshot = useMemo(() => scope.getSnapshot.bind(scope), [scope])
  const state = useSyncExternalStore(subscribe, getSnapshot)
  const settings = state.value ?? defaults
  // Editability follows the Host's answer for this entry alone; a field that
  // fails to decode must not turn the whole page read-only.
  const writable = state.writable
  const zh = isChinese(settings)
  const t = (chinese: string, english: string) => localText(zh, chinese, english)
  const set = (key: keyof EnvironmentSettings, value: unknown) => void scope.set(key, value)
  const toggle = (key: keyof EnvironmentSettings, label: string) => (
    <label style={row}><input type="checkbox" checked={Boolean(settings[key])} disabled={!writable} onChange={event => set(key, event.target.checked)} />{label}</label>
  )
  return <section style={{ maxWidth: 760, display: 'flex', flexDirection: 'column', gap: 14 }}>
    <h2 style={{ margin: 0 }}>{t('环境上下文', 'Environment Context')}</h2>
    <p>{t('可见会话会自动上报环境状态；生成时读取对应会话的报告作为运行时上下文，不创建聊天消息。', 'Visible sessions report their environment automatically. At generation, the Host reads the corresponding session report as runtime context, not as a chat message.')}</p>

    <div style={box}>
      <h3>{t('总开关', 'General')}</h3>
      {toggle('enabled', t('启用环境上下文', 'Enable environment context'))}
    </div>

    <div style={box}>
      <h3>{t('时间', 'Time')}</h3>
      {toggle('injectTime', t('注入本地时间', 'Inject local time'))}
      {toggle('injectTimezone', t('注入时区', 'Inject time zone'))}
      {toggle('injectWeekday', t('注入星期', 'Inject weekday'))}
    </div>

    <div style={box}>
      <h3>{t('天气与地点', 'Weather and Location')}</h3>
      {toggle('injectWeather', t('注入天气', 'Inject weather'))}
      <label>{t('天气提供方', 'Weather provider')} <select disabled={!writable} value={settings.weatherProvider} onChange={event => set('weatherProvider', event.target.value)}>
        <option value="auto">{t('自动（Open-Meteo → MET Norway → wttr.in）', 'Auto (Open-Meteo → MET Norway → wttr.in)')}</option>
        <option value="open-meteo">Open-Meteo</option>
        <option value="met-norway">MET Norway</option>
        <option value="wttr.in">wttr.in</option>
      </select></label>
      <label>{t('地点来源', 'Location source')} <select disabled={!writable} value={settings.locationMode} onChange={event => set('locationMode', event.target.value)}>
        <option value="manual">{t('手动地点', 'Manual location')}</option>
        <option value="auto">{t('浏览器设备定位', 'Browser device geolocation')}</option>
      </select></label>
      {settings.locationMode === 'manual'
        ? <label>{t('地点', 'Location')} <input disabled={!writable} value={settings.manualLocation} onChange={event => set('manualLocation', event.target.value)} placeholder={t('例如：武汉；重名时填写宜昌市', 'Example: London; add a region when names are ambiguous')} /></label>
        : <label>{t('反向地址解析', 'Reverse geocoding')} <select disabled={!writable} value={settings.reverseGeocodingProvider} onChange={event => set('reverseGeocodingProvider', event.target.value)}>
          <option value="auto">{t('自动（Nominatim → BigDataCloud → Photon）', 'Auto (Nominatim → BigDataCloud → Photon)')}</option>
          <option value="nominatim">Nominatim</option>
          <option value="bigdatacloud">BigDataCloud</option>
          <option value="photon">Photon</option>
        </select></label>}
      <div style={row}>
        {toggle('showLocation', t('显示地点', 'Show location'))}
        {toggle('showCondition', t('天气状况', 'Condition'))}
        {toggle('showTemperature', t('温度', 'Temperature'))}
        {toggle('showFeelsLike', t('体感温度', 'Feels-like temperature'))}
        {toggle('showHumidity', t('湿度', 'Humidity'))}
        {toggle('showWind', t('风速', 'Wind'))}
      </div>
      <label>{t('天气刷新间隔（5–180 分钟）', 'Weather refresh interval (5–180 minutes)')} <input disabled={!writable} type="number" min={5} max={180} value={settings.weatherRefreshMinutes} onChange={event => set('weatherRefreshMinutes', Number(event.target.value))} /></label>
      <label>{t('定位刷新间隔（5–60 分钟）', 'Location refresh interval (5–60 minutes)')} <input disabled={!writable} type="number" min={5} max={60} value={settings.locationRefreshMinutes} onChange={event => set('locationRefreshMinutes', Number(event.target.value))} /></label>
      <small>{t('自动定位不读取公网 IP。后台仅使用已获授权的浏览器定位；需要首次授权时，请点下方“立即测试并强制刷新”。自动模式按列表顺序尝试服务。', 'Location never uses your public IP. Background collection requires existing geolocation permission; click “Test now and force refresh” below to request access. Automatic mode tries providers in the listed order.')}</small>
    </div>

    <div style={box}>
      <h3>{t('电量', 'Battery')}</h3>
      {toggle('injectBattery', t('注入电量', 'Inject battery level'))}
      {toggle('showCharging', t('显示充电状态', 'Show charging state'))}
      <small>{t('每次刷新直接读取 Battery Status API，不缓存旧电量。', 'Every refresh reads the Battery Status API directly; old battery values are not cached.')}</small>
    </div>

    <div style={box}>
      <h3>{t('设备信息', 'Device Information')}</h3>
      {toggle('injectDevice', t('注入设备信息', 'Inject device information'))}
      <label>{t('设备名称', 'Device name')} <input disabled={!writable} value={settings.customDeviceName} onChange={event => set('customDeviceName', event.target.value)} placeholder={t('留空使用系统设备名称', 'Leave blank to use the system device name')} /></label>
      {toggle('showDeviceName', t('显示设备名称', 'Show device name'))}
      {toggle('showDeviceModel', t('显示设备型号', 'Show device model'))}
      {toggle('showDevicePlatform', t('显示平台', 'Show platform'))}
    </div>

    <div style={box}>
      <Preview collector={collector} settings={settings} ready={state.status === 'ready' && Boolean(state.value) && settings.enabled} />
    </div>
  </section>
}

export const inject = ['slots', 'configForms']
async function post(id: string, body: object, signal: AbortSignal) {
  const response = await fetch(snapshotUrl(id), {
    method: 'POST', cache: 'no-store', headers: { 'content-type': 'application/json' },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

const sessionSlot = 'conversation.session.header.actions'
// These renderer typings predate this standard session slot. No cross-plugin
// runtime import: inject waits for its actual list declaration (if present).
interface HeaderSlots {
  inject(name: typeof sessionSlot, setup: () => () => void): () => void
  register(spec: { name: typeof sessionSlot; id: string }, component: (props: { sessionId: string }) => null): () => void
}
export function apply(ctx: Context) {
  const scope = ctx.configForms.get<EnvironmentSettings>('environment-context')
  ctx.effect(() => ctx.configForms.whileServed(['environment-context'], () => {
    let suspended = false
    const collector = createCollector({
      settings() { const state = scope.getSnapshot(); return state.status === 'ready' ? state.value : undefined },
      visible: () => !suspended && document.visibilityState === 'visible',
      everyMinute(run) { const timer = window.setInterval(run, 60_000); return () => window.clearInterval(timer) },
      async begin(id, key, signal) {
        const { captureId } = await post(id, { begin: true, collectionKey: key }, signal)
        if (typeof captureId !== 'string' || !captureId) throw new Error('Missing captureId')
        return captureId
      },
      collect: createObservations(),
      async publish(id, snapshot, key, signal, captureId) {
        const result = await post(id, { ...snapshot, collectionKey: key, captureId }, signal)
        if (!result.accepted) throw new Error(localText(isChinese(), '采样已失效或已有更新的报告', 'Capture expired or superseded'))
      },
      onError: error => console.warn('[environment-context] Could not refresh session report:', error),
    })
    const lifecycle = new AbortController(), events = { signal: lifecycle.signal }
    const suspend = () => { suspended = true; collector.reconcile() }
    const resume = () => { suspended = false; collector.reconcile() }
    document.addEventListener('visibilitychange', collector.reconcile, events)
    document.addEventListener('freeze', suspend, events)
    document.addEventListener('resume', resume, events)
    window.addEventListener('pagehide', suspend, events)
    window.addEventListener('pageshow', resume, events)
    window.addEventListener('focus', collector.wake, events)
    const unwatch = scope.subscribe(collector.reconcile)
    function SessionReporter({ sessionId }: { sessionId: string }) {
      useLayoutEffect(() => collector.mount(sessionId), [sessionId])
      return null
    }
    const headers = ctx.slots as unknown as HeaderSlots
    const unregisterHeader = headers.inject(sessionSlot, () => headers.register({ name: sessionSlot, id: 'environment-context-reporter' }, SessionReporter))
    const unregisterSection = ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section', id: 'environment-context', order: 35,
      label: () => localText(isChinese(), '环境上下文', 'Environment Context'),
      inject: () => ({ scope, collector }),
    }, Section))
    return () => { collector.dispose(); lifecycle.abort(); unwatch(); unregisterSection(); unregisterHeader() }
  }))
}
