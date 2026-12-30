# Changelog

## 0.8.2 — 2026-12-30

- Require DSH `>=0.4.0-rc.2` in `engines.dsh` and all DSH peers. Use 0.8.1 on DSH 0.3.
- Update the SDK to 0.4.0-rc.2 and Cordis to 4.3. Remove obsolete pnpm release-age exceptions. Collection, settings and prompt injection are unchanged.

## 0.8.1 — 2026-12-14

- Spell out the existing DSH range as `>=0.3.0-rc.1 <0.4.0-0` in `engines.dsh` and all DSH peers. RC1 remains supported; 0.4.0 prereleases remain excluded.
- Update development packages to 0.3.0-rc.2 and test both boundaries with DSH's compatibility checker. No changes to collection, settings or prompt injection.

## 0.8.0 — 2026-12-14

- Target DSH 0.3.0-rc.1, Cordis 4.2 and React 19. Keep the existing entry ID, settings and per-session reporting protocol. Use 0.7.1 for DSH 0.2.2-rc.5.
- Compile the session reporter against the conversation slot contract and keep the browser factory out of its TypeScript declarations.
- Test prompt assembly with the RC1 session projection service and verify volatile settings on the resolved Cordis configuration.

## 0.7.1 — 2026-12-13

- Order reports for a shared session by the single-use capture IDs issued by the Host before collection. A fast browser clock cannot block a later capture, and a delayed upload cannot restore a cleared report.
- Preserve the age of cached weather and location readings, GPS fixes and battery readings on the Host clock. Collection changes and Host restarts invalidate pending captures.
- Update the Host and browser plugin together and reload existing tabs. Each session capture now needs one additional request before sensor reads. Unscoped manual previews stay local.

## 0.7.0 — 2026-12-11

- Report browser data for the visible conversation rather than only while the settings page is open. Bind reports to a session and the collection settings that produced them; an anonymous request never selects a different session's last report.
- Suppress expired location, weather and battery readings with a timestamp at sampling time. A new report for an explicitly changed collection source can fill that turn's pending data without invalidating every tool step on ordinary updates.
- Keep the reporting browser's clock separate from a manual weather city's time zone.

## 0.6.0 — 2026-12-02

- 动态运行时上下文改为**每个执行轮采样一次**：同一轮内多次组装复用同一份文本，下一轮才刷新。此前每次组装都会重新取时间/天气，导致同轮工具步骤之间文本反复变化。
- 缓存键使用 `scope` + `AbortSignal`（宿主每轮新建 signal），并以 `JSON.stringify(settings)` 校验配置版本；显式设置变更立即生效，HTTP 预览仍实时，浏览器上报快照下一轮生效。
- 始终返回完整上下文文本，不在第二次组装时返回空，避免宿主按完整快照撤回本插件贡献。
- 测试覆盖真实 HTTP / 设置 / 组装路径：同轮稳定、跨轮刷新、跨 scope 隔离、无 signal 的即时预览。
- README / README_EN / AGENT_NOTE 补充采样边界：运行中追加或合入同一轮的消息不会触发刷新。

## 0.5.0 — 2026-11-30

- Switch environment injection from a dynamic system-prompt section to a dynamic runtime context (`systemPrompt.context()`, `name: environment-context`, default `order: 20`). Every assembly appends the latest snapshot as a sourced user-role context message at the tail of the model input, so the system-prompt prefix stays byte-stable.
- Fix the resulting prefix-cache invalidation: the old section embedded a second-resolution timestamp in the system prompt on every assembly, which forced a 0% prompt-cache hit rate. After this change, measured prefix-cache hits are 95%–99%.
- Keep `sectionOrder` as the context order, so existing profile configs keep working unchanged.
- Update README.md / README_EN.md and AGENT_NOTE.md to describe context-based injection. Tests now assert the runtime context is registered (`assembly.contexts`), rendered by `renderContextSections`, and gone after dispose.

## 0.4.0 — 2026-10-02

- Adapt to **DSH 0.2.0-rc.2**: user settings are now volatile `Config` fields read through the plugin entry during every prompt assembly, and the settings page binds that entry's form through `ctx.configForms`.
- Remove the deleted `installSettingsSection`, `settingsNamespace`, and `settingsScope` APIs, and the `dsh-client-runtime` / `dsh-client-web-react` client imports.
- Register the injected section with `interpolate: false`, so snapshot text (place names, weather wording, a custom device name) can never be read as prompt variables.
- Follow the entry snapshot's `writable` alone for editability, so a single field that fails to decode cannot lock the settings page.
- Keep `sectionOrder` ordinary configuration rather than a user setting; the HTTP snapshot route stays a raw `webServer` exact route.
- Tests now reproduce the real Host form projection and decode it the way the browser does, drive the real `ctx.settings.update()` against a real Loader entry (real `Entry._commitVolatile` and its `loader/volatile-update` event; only the profile YAML persistence and root-Include reconcile are stubbed) asserting the next assembly renders the new value while the plugin is applied exactly once, drive the real `systemPrompt` service, and load the shipped browser bundle through the `ModuleLoader` protocol.

## 0.3.4 — 2026-08-19

- Add automatic weather-provider failover in the fixed order Open-Meteo → MET Norway → wttr.in.
- Keep explicit weather-provider selections strict instead of silently switching providers.
- Treat every preferred-language string beginning with `zh`, including `zh-CN`, `zh-TW`, and `zh_CN`, as Chinese.
- Localize the complete settings page into English for non-Chinese browser languages.
- Replace machine-specific README examples with generic location and device placeholders.

## 0.3.3 — 2026-08-19

- Detect the browser's preferred language from every submitted environment snapshot.
- Canonicalize BCP 47 language tags, inject Chinese when the primary language resolves to `zh`, and use English otherwise.
- Localize weather conditions, wind directions, and geocoded locations while isolating caches by language.
- Document complete Chinese and English injection examples in both READMEs.

## 0.3.2 — 2026-08-18

- Register a native DSH “Environment Context” settings page.
- Add Open-Meteo, MET Norway, and wttr.in weather providers with fallback.
- Add Nominatim, BigDataCloud, and Photon reverse geocoding with ordered fallback.
- Add manual and browser-geolocation modes, provider-keyed stale caches, battery and Host system-device collection.
- Add live prompt preview and force-refresh diagnostics.
- Use dynamic `systemPrompt.section()` injection without chat timeline messages.
- Fix DSH client discovery and Windows PowerShell UTF-8 system information.
