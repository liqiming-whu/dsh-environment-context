# DSH Environment Context

[简体中文](README.md)

Time, weather, location, battery and system-device context for DeepSeek Harness. Opening a conversation is enough to start collection; the settings page need not stay open. The model receives a runtime snapshot for its session rather than a changing system prompt.

## Compatibility

**0.8.2** requires DSH `>=0.4.0-rc.2` and uses the DSH 0.4.0-rc.2 SDK, Cordis 4.3 and the host's React 19.

On DSH 0.3, stay on [v0.8.1](https://github.com/liqiming-whu/dsh-environment-context/releases/tag/v0.8.1). On DSH 0.2.2-rc.5, stay on [v0.7.1](https://github.com/liqiming-whu/dsh-environment-context/releases/tag/v0.7.1).

Existing settings carry over. User settings are volatile fields on the plugin `Config`: saving a change requires neither a plugin restart nor a new conversation. Display settings take effect at the next assembly; changing how data is collected requires a matching report from that session before new readings appear.

## Install

Copy the link to [dsh-environment-context-0.8.2.tgz](https://github.com/liqiming-whu/dsh-environment-context/releases/download/v0.8.2/dsh-environment-context-0.8.2.tgz) into **Plugins → Add plugin**. Alternatively, download the tarball and run this in its directory:

```powershell
dsh plugin --profile desktop add ./dsh-environment-context-0.8.2.tgz
```

Fully quit Desktop before updating its profile from the CLI. For `dsh web`, replace `desktop` with `web`. Update Host and Client together and reload existing tabs, then open **Settings → Environment Context**.

> [!NOTE]
Environment text is appended at the tail of the model input, so a ticking clock does not invalidate the system-prompt prefix. This does not guarantee a particular prefix-cache hit rate for any provider or request.

## Features

- Automatic browser-language detection: preferred-language strings beginning with `zh` (including `zh-CN`, `zh-TW`, and `zh_CN`) use Chinese; every other language uses English. The configured `locale` is only a fallback when the browser language is unavailable.
- The settings-page title, fields, options, help text, and status messages follow the same Chinese/English rule.
- Independent toggles for time, time zone, and weekday.
- Open-Meteo, MET Norway, and wttr.in. Auto mode fails over strictly in this order: Open-Meteo → MET Norway → wttr.in; an explicitly selected provider is used alone.
- Language-aligned weather conditions, wind directions, and location requests.
- Manual city or browser Geolocation; no proxy-address or public-IP geolocation.
- Nominatim, BigDataCloud, and Photon reverse geocoding with ordered automatic fallback.
- Address caches keyed by reverse-geocoding provider and language; weather caches keyed by provider, coordinates, and language.
- A failed weather or location refresh can use only a matching cache entry, marked stale; the Host still checks the age of that field. Battery failures do not reuse the previous reading.
- Independent location, condition, temperature, feels-like, humidity, and wind toggles.
- Browser battery, charging state, Host system name/model/platform, and a custom device name.
- The native settings page offers a preview, diagnostics and a manual force-refresh test; regular collection does not depend on it.

## Which session supplies the readings?

- A **visible conversation** is the collection point. Once configuration is ready and the plugin is enabled, the browser attempts collection on first display, on return to visibility or focus, and about once a minute. Concurrent attempts are deduplicated; weather and location retain their own cache intervals. Closing or hiding the page does not start a Host polling job. A new, empty conversation may not have mounted its session header yet, so its first request need not contain weather or battery readings. Unattended collection does not prompt for geolocation permission; use the manual test in Settings to grant it.
- A report must match both the **session ID** (`sessionId`) and the **collection settings** (`collectionKey`). Before reading sensors, the browser obtains a single-use `captureId`. The Host orders captures by issuance, so a late upload from an earlier start cannot replace a newer accepted sample. The plugin cannot tell which device sent a message. Different sessions never borrow one another’s location, battery or browser time zone.
- **Update the Host and browser plugin together and reload open tabs.** Each session capture takes one extra round trip. Clearing a session cancels its pending captures. Collection changes and Host restarts cancel all of them. Field ages at browser capture are carried back to the Host start time, so network delay can cause slightly earlier expiry.
- **No session, no browser report.** A bare `GET /api/environment-context/snapshot` does not return another session’s report. An assembly without a session uses the Host clock and configured fallbacks; unavailable browser readings are omitted or shown as unavailable. A manual test in a standalone settings page previews locally rather than writing to an arbitrary session.
- **Age is checked per field**, not when the enclosing report was last posted. Battery expires after three minutes; weather and location expire at `weatherRefreshMinutes` (default 30) and `locationRefreshMinutes` (default 10), respectively. Reposting a cached value cannot extend its lifetime. Current time and weekday use the Host clock in the reporting browser’s valid time zone, or the Host’s local zone if unavailable. Looking up weather for a city in another zone does not change the local clock.

## Injection and privacy

The plugin uses DSH's official `systemPrompt.context()` to register one ordered runtime context (`name: environment-context`, default `order: 20`). The Host still calls the provider on every assembly, but the plugin caches the complete text by `scope + signal`: the first assembly of each execution turn samples time and environment; tool steps and admission refreshes reuse that text, and the next turn resamples. The Host appends the full contribution as a sourced user-role snapshot at the tail of the model input (`source.form = "snapshot"`). It never rewrites the system prompt and never calls `agent.inject()`. DSH still records the assembled model-visible request for replay and audit.

A turn is a Host execution turn; steering merged into an existing turn does not start a new sample. Display changes and disabling injection apply on the next assembly. Changing collection settings (for example city, provider or refresh interval) invalidates the old report. The first report matching the new `collectionKey` for this session can fill the pending reading on the next assembly of that same turn. Subsequent timer POSTs do not break the cache: ordinary reports and clears are reflected when the next turn samples. HTTP report previews stay live; missing `scope` or `signal` bypasses the turn cache, not session isolation.

This stabilizes only this plugin's contribution. It does not stop the Host from producing per-request snapshots or freeze permissions, cwd, or other context. Later requests must still return the complete cached text, not an empty string that would withdraw the contribution.

That section is registered with `interpolate: false`: snapshot text (place names, weather wording, a custom device name) is never resolved as a `{{variable}}`, so external data cannot be mistaken for a prompt variable.

### Bilingual injection examples

When the browser's preferred language begins with `zh`, such as `zh-CN`, `zh-TW`, or `zh_CN`:

```text
【现实环境信息】
当前时间：2026年8月19日 17:36:49
时区：Asia/Shanghai
星期：星期三
地点：<当前地点>
天气：小毛毛雨
温度：34.4°C（体感：38.7°C）
湿度：52%
风速：8.2 km/h 东北
电量：100%
充电状态：充电中
设备信息：
设备名称：<设备名称>
设备型号：<设备型号>
平台：Microsoft Windows 11
```

For every non-Chinese browser language, such as `en-US`, `ja-JP`, or `fr-FR`:

```text
[Current environment]
Local time: Aug 19, 2026, 5:36:49 PM
Time zone: Asia/Shanghai
Weekday: Wednesday
Location: <Current location>
Weather: Light drizzle
Temperature: 34.4°C (feels like 38.7°C)
Humidity: 52%
Wind: 8.2 km/h NE
Battery: 100%
Charging: yes
Device:
Name: <Device name>
Model: <Device model>
Platform: Microsoft Windows 11
```

Prompt language follows the preferred language in the matching report for this session, falling back to configuration when no report or language is available. Location, weather condition and wind direction use language-specific requests and caches.

A manual city name goes to Open-Meteo Geocoding. Coordinates go to the selected weather provider and, for automatic location, to the reverse-geocoding service. Auto modes try providers in the documented order and stop on success. The battery describes the reporting browser; system name, model and platform describe the DSH Host, not necessarily the browser device. The Host report cache is in memory and disappears on restart; fields already included in a model request remain part of its audit record. Binding reports to a session prevents accidental mixing; it is not device authentication or an access-control boundary.

## Development

Use Node.js `^24.22.3 || >=26.13.1` and pnpm 11 (the project pins 11.19.0).

```powershell
pnpm install --frozen-lockfile
pnpm run check
pnpm pack
```

Verification covers the Host settings form and real Loader entry, `systemPrompt` assembly, browser module loading, and weather/geocoding failover. Regression tests also cover clients 30 seconds ahead and behind in a shared session, delayed uploads, clears, Host restarts, field expiry and turn caching.

## License

[MIT](LICENSE)
