import type { EnvironmentSettings } from './context.ts'

/** Stable identity of inputs that determine what the browser collects, not how the Host renders it. */
export function collectionKey(s: EnvironmentSettings): string {
  return JSON.stringify([
    s.locale, s.injectBattery, s.injectDevice,
    s.injectWeather ? [
      s.weatherProvider, s.weatherRefreshMinutes, s.locationRefreshMinutes,
      s.locationMode, s.locationMode === 'manual' ? s.manualLocation.trim() : s.reverseGeocodingProvider,
    ] : null,
  ])
}
