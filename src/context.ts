export interface EnvironmentSnapshot {
  capturedAt: string
  collectionKey?: string
  locale?: string
  time?: { iso?: string; timeZone?: string }
  location?: { label?: string; latitude?: number; longitude?: number; stale?: boolean; fetchedAt?: string; ageSeconds?: number; [key: string]: unknown } | null
  weather?: { condition?: string; temperature?: number | null; feelsLike?: number | null; humidity?: number | null; windSpeed?: number | null; windDirection?: string; fetchedAt?: string; stale?: boolean; [key: string]: unknown } | null
  battery?: { percentage: number; charging: boolean; fetchedAt?: string; stale?: boolean; [key: string]: unknown } | null
  device?: { name?: string; model?: string; platform?: string; [key: string]: unknown } | null
  errors?: Record<string, string>
  warnings?: Record<string, string>
  meta?: Record<string, unknown>
}

export interface EnvironmentSettings {
  enabled: boolean; locale: string
  injectTime: boolean; injectTimezone: boolean; injectWeekday: boolean
  injectWeather: boolean; showLocation: boolean; showCondition: boolean; showTemperature: boolean; showFeelsLike: boolean; showHumidity: boolean; showWind: boolean
  weatherProvider: 'auto' | 'open-meteo' | 'met-norway' | 'wttr.in'
  locationMode: 'manual' | 'auto'; reverseGeocodingProvider: 'auto' | 'nominatim' | 'bigdatacloud' | 'photon'; manualLocation: string
  weatherRefreshMinutes: number; locationRefreshMinutes: number
  injectBattery: boolean; showCharging: boolean
  injectDevice: boolean; showDeviceName: boolean; showDeviceModel: boolean; showDevicePlatform: boolean; customDeviceName: string
}

export function sanitizeInline(value: unknown, max = 160): string { return String(value ?? '').replace(/[\u0000-\u001f\u007f<>]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) }
export function validateSnapshot(value: unknown): EnvironmentSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { capturedAt } = value as Record<string, unknown>
  if (typeof capturedAt !== 'string' || capturedAt.length > 40 || !Number.isFinite(Date.parse(capturedAt))) return null
  return JSON.parse(JSON.stringify(value)) as EnvironmentSnapshot
}
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const num = (v: number) => String(Number(v.toFixed(1)))
export function classifyEnvironmentLanguage(value: unknown): 'zh' | 'en' | undefined {
  const candidate = sanitizeInline(value, 35).toLowerCase().replace(/_/g, '-')
  return candidate ? (candidate.startsWith('zh') ? 'zh' : 'en') : undefined
}

interface TimedField { stale?: boolean; fetchedAt?: string }
const MINUTE = 60_000
const BATTERY_MAX_AGE = 3 * MINUTE // Allow jitter and one missed browser heartbeat.
function assessAge(capture: number, field: TimedField, ttl: number, now: number, sampleTime?: number) {
  const fetched = field.fetchedAt === undefined ? capture : Date.parse(field.fetchedAt)
  // Apply Date's time clip to optional GPS milliseconds before formatting them.
  const at = new Date(Math.min(capture, fetched, sampleTime ?? Infinity)).getTime()
  const age = now - at
  return { at, expired: !Number.isFinite(age) || age >= ttl || age < -MINUTE }
}
function gpsTime(loc: EnvironmentSnapshot['location']) {
  return loc?.provider === 'browser-geolocation' && finite(loc.timestamp) ? loc.timestamp : undefined
}

/** Diagnostic HTTP views keep the measured value but never echo an expired field as fresh. */
export function annotateSnapshotAge(snapshot: EnvironmentSnapshot | null, s: EnvironmentSettings, now = new Date()): EnvironmentSnapshot | null {
  if (!snapshot) return null
  const capture = Date.parse(snapshot.capturedAt)
  function annotate<T extends TimedField>(value: T | undefined | null, ttl: number, sampleTime?: number, flagged = false) {
    if (!value) return value
    const { at, expired } = assessAge(capture, value, ttl, now.getTime(), sampleTime)
    return { ...value, stale: expired || flagged || value.stale === true, expired,
      fetchedAt: Number.isFinite(at) ? new Date(at).toISOString() : value.fetchedAt }
  }
  return { ...snapshot, battery: annotate(snapshot.battery, BATTERY_MAX_AGE),
    location: annotate(snapshot.location, s.locationRefreshMinutes * MINUTE, gpsTime(snapshot.location), snapshot.location?.addressStale === true),
    weather: annotate(snapshot.weather, s.weatherRefreshMinutes * MINUTE) }
}
function usableZone(value: unknown): string | undefined {
  const zone = sanitizeInline(value, 80)
  if (!zone) return undefined
  try { new Intl.DateTimeFormat('en', { timeZone: zone }); return zone } catch { return undefined }
}

export function formatEnvironment(snapshot: EnvironmentSnapshot | null, s: EnvironmentSettings, now = new Date()): string {
  if (!s.enabled) return ''
  const zh = (classifyEnvironmentLanguage(snapshot?.locale) ?? classifyEnvironmentLanguage(s.locale)) === 'zh'
  const locale = zh ? 'zh-CN' : 'en-US'
  const unavailable = zh ? '暂不可用' : 'unavailable'
  const zone = usableZone(snapshot?.time?.timeZone)
  const lines = [zh ? '【现实环境信息】' : '[Current environment]']
  const notes: string[] = []
  const field = (cn: string, en: string, value: string) => lines.push(zh ? `${cn}：${value}` : `${en}: ${value}`)
  const capture = Date.parse(snapshot?.capturedAt ?? '')

  // Timestamp the field, not just its enclosing POST: a fresh report may reuse an old cached reading.
  function current<T extends TimedField>(value: T | null | undefined, ttl: number, label: string, sampleTime?: number, flagged = false): T | undefined {
    if (!value) return undefined
    const { at, expired } = assessAge(capture, value, ttl, now.getTime(), sampleTime)
    if (expired || value.stale || flagged) {
      const stamp = Number.isFinite(at) ? new Date(at).toISOString() : ''
      const reason = expired ? (zh ? '数据过期或时间无效，已隐藏' : 'expired or invalid reading, omitted') : (zh ? '使用旧缓存' : 'using stale cache')
      notes.push(`${label}: ${reason}${stamp ? ` (${stamp})` : ''}`)
    }
    return expired ? undefined : value
  }

  if (s.injectTime) field('当前时间', 'Local time', new Intl.DateTimeFormat(locale, {dateStyle:'medium', timeStyle:'medium', timeZone:zone}).format(now))
  if (s.injectTimezone && zone) field('时区', 'Time zone', zone)
  if (s.injectWeekday) field('星期', 'Weekday', new Intl.DateTimeFormat(locale, {weekday:'long', timeZone:zone}).format(now))
  if (s.injectWeather) {
    if (s.showLocation) {
      const loc = snapshot?.location
      const l = current(loc, s.locationRefreshMinutes * MINUTE, zh ? '定位' : 'Location', gpsTime(loc), loc?.addressStale === true)
      field('地点', 'Location', sanitizeInline(l?.label || unavailable))
    }
    if (s.showCondition || s.showTemperature || s.showHumidity || s.showWind) {
      const w = current(snapshot?.weather, s.weatherRefreshMinutes * MINUTE, zh ? '天气' : 'Weather')
      if (s.showCondition) field('天气', 'Weather', sanitizeInline(w?.condition || unavailable, 80))
      if (s.showTemperature && finite(w?.temperature)) {
        let t = `${num(w.temperature)}°C`
        if (s.showFeelsLike && finite(w?.feelsLike)) t += zh ? `（体感：${num(w.feelsLike)}°C）` : ` (feels like ${num(w.feelsLike)}°C)`
        field('温度', 'Temperature', t)
      }
      if (s.showHumidity && finite(w?.humidity)) field('湿度', 'Humidity', `${num(w.humidity)}%`)
      if (s.showWind && finite(w?.windSpeed)) field('风速', 'Wind', `${num(w.windSpeed)} km/h${w.windDirection ? ` ${sanitizeInline(w.windDirection, 24)}` : ''}`)
    }
  }
  if (s.injectBattery) {
    const b = current(snapshot?.battery, BATTERY_MAX_AGE, zh ? '电量' : 'Battery')
    field('电量', 'Battery', b && finite(b.percentage) ? `${Math.round(b.percentage)}%` : unavailable)
    if (b && finite(b.percentage) && s.showCharging && typeof b.charging === 'boolean') field('充电状态', 'Charging', b.charging ? (zh ? '充电中' : 'yes') : (zh ? '未充电' : 'no'))
  }
  if (s.injectDevice) {
    const d = snapshot?.device, unknown = zh ? '未知平台' : 'unknown platform', missing = zh ? '浏览器未提供' : 'unavailable'
    const platform = sanitizeInline(d?.platform || unknown, 80), model = sanitizeInline(d?.model || missing, 80)
    const name = sanitizeInline(s.customDeviceName || d?.name || (platform !== unknown ? (zh ? `${platform} 设备` : `${platform} device`) : missing), 80)
    lines.push(zh ? '设备信息：' : 'Device:')
    if (s.showDeviceName) field('设备名称', 'Name', name)
    if (s.showDeviceModel) field('设备型号', 'Model', model)
    if (s.showDevicePlatform) field('平台', 'Platform', platform)
  }
  if (notes.length) field('数据状态', 'Data status', notes.join(zh ? '；' : '; '))
  return lines.join('\n')
}
