import { classifyEnvironmentLanguage, type EnvironmentSettings, type EnvironmentSnapshot } from '../context.ts'
import { createStatusService } from './weather.js'

export const currentLocale = (settings?: EnvironmentSettings) => navigator.language || settings?.locale || 'en-US'
export const isChinese = (settings?: EnvironmentSettings) => classifyEnvironmentLanguage(currentLocale(settings)) === 'zh'
export const localText = (zh: boolean, chinese: string, english: string) => zh ? chinese : english

/** A heartbeat must never be the operation that prompts the user. Fail closed on
 * browsers without a usable Permissions API; manual Test is the opt-in gesture. */
async function position(settings: EnvironmentSettings, force: boolean, signal: AbortSignal, zh: boolean) {
  if (!navigator.geolocation) throw new Error(localText(zh, '当前浏览器不支持设备定位', 'This browser does not support device geolocation'))
  if (!force) {
    const permission = await navigator.permissions?.query({ name: 'geolocation' }).catch(() => undefined)
    if (permission?.state !== 'granted') throw new Error(localText(zh, '未获定位授权；可在设置中手动测试', 'Location not authorized; use Test in settings to request access'))
  }
  signal.throwIfAborted()
  return new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error => {
    const messages: Record<number, string> = zh
      ? { 1: '浏览器定位权限被拒绝', 2: '浏览器暂时无法获取位置', 3: '浏览器定位超时' }
      : { 1: 'Browser geolocation permission was denied', 2: 'The browser cannot determine the location', 3: 'Browser geolocation timed out' }
    reject(new Error(messages[error.code] || error.message))
  }, { enableHighAccuracy: false, timeout: 8_000, maximumAge: force ? 0 : settings.locationRefreshMinutes * 60_000 }))
}

type BatteryNavigator = Navigator & { getBattery?(): Promise<{ level: number; charging: boolean }> }
async function battery(zh: boolean) {
  const nav = navigator as BatteryNavigator
  if (typeof nav.getBattery !== 'function') throw new Error(localText(zh, '当前浏览器不支持 Battery Status API', 'This browser does not support the Battery Status API'))
  const result = await nav.getBattery()
  return { percentage: Math.round(result.level * 100), charging: Boolean(result.charging), fetchedAt: new Date().toISOString() }
}

export function createObservations() {
  const weather = createStatusService()
  return async function collect(settings: EnvironmentSettings, force: boolean, signal: AbortSignal): Promise<EnvironmentSnapshot> {
    const locale = currentLocale(settings), zh = isChinese(settings)
    const capturedAt = new Date().toISOString()
    const errors: Record<string, string> = {}, warnings: Record<string, string> = {}
    const snapshot: EnvironmentSnapshot = {
      capturedAt, locale, time: { iso: capturedAt, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || '' },
      battery: null, device: null, location: null, weather: null, errors, warnings, meta: { forceRefresh: force },
    }
    const tasks: Promise<void>[] = []
    const capture = (key: string, read: () => Promise<void>) => tasks.push(read().catch(error => { errors[key] = String(error?.message || error) }))
    if (settings.injectDevice) capture('device', async () => {
      const response = await fetch('/api/environment-context/system', { cache: 'no-store', signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) })
      if (!response.ok) throw new Error(`${localText(zh, '系统环境接口', 'System environment endpoint')} HTTP ${response.status}`)
      const system = await response.json()
      snapshot.device = system.device
      Object.assign(errors, system.errors)
    })
    if (settings.injectBattery) capture('battery', async () => { snapshot.battery = await battery(zh) })
    if (settings.injectWeather) capture('weather', async () => {
      const query: Record<string, string> = {
        force: force ? '1' : '0', weather: '1', locale, provider: settings.weatherProvider, locationMode: settings.locationMode,
        reverseGeocodingProvider: settings.reverseGeocodingProvider, locationRefreshMinutes: String(settings.locationRefreshMinutes),
        weatherRefreshMinutes: String(settings.weatherRefreshMinutes),
      }
      if (settings.locationMode === 'manual') query.location = settings.manualLocation
      else {
        try {
          const fix = await position(settings, force, signal, zh)
          Object.assign(query, { latitude: String(fix.coords.latitude), longitude: String(fix.coords.longitude),
            accuracy: String(fix.coords.accuracy), locationTimestamp: String(fix.timestamp) })
        } catch (error) { errors.location = String((error as Error).message || error); return }
      }
      // A late position callback cannot start reverse geocoding after unmount/hide.
      signal.throwIfAborted()
      const status = await weather(query)
      snapshot.location = status.location
      snapshot.weather = status.weather
      Object.assign(errors, status.errors)
      Object.assign(warnings, status.warnings)
    })
    await Promise.all(tasks)
    return snapshot
  }
}
