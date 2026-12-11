import React, { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { formatEnvironment, type EnvironmentSettings } from '../context.ts'
import type { Collector } from './collector.ts'
import { isChinese, localText } from './observations.ts'

export const snapshotUrl = (id: string) => `/api/environment-context/snapshot?sessionId=${encodeURIComponent(id)}`

/** No periodic/focus effects here. A preview can read the Host or explicitly
 * request a sample; it cannot choose its own reporting session. */
export function Preview({ collector, settings, ready }: { collector: Collector; settings: EnvironmentSettings; ready: boolean }) {
  const zh = isChinese(settings)
  const t = (chinese: string, english: string) => localText(zh, chinese, english)
  const [preview, setPreview] = useState(''), [status, setStatus] = useState(''), [busy, setBusy] = useState(false)
  const sessionId = useSyncExternalStore(collector.subscribe, collector.session)
  const owner = useRef<AbortController | undefined>(undefined)
  useLayoutEffect(() => {
    const view = new AbortController()
    owner.current = view
    setBusy(false); setStatus('')
    if (!ready) setPreview(t('当前未启用或尚未就绪', 'Disabled or not ready'))
    else if (!sessionId) setPreview(t('没有可确认的当前会话；可手动测试本机预览，不会发送快照。', 'No confirmed session. Test for a local preview without publishing a snapshot.'))
    else {
      setPreview(t('正在读取会话快照…', 'Reading session snapshot…'))
      void (async () => {
        const response = await fetch(snapshotUrl(sessionId), { cache: 'no-store', signal: view.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const { prompt } = await response.json()
        if (!view.signal.aborted && collector.session() === sessionId) setPreview(prompt || t('当前未注入任何内容', 'No environment context is currently injected'))
      })().catch(error => { if (!view.signal.aborted) setPreview(`${t('读取失败', 'Read failed')}: ${error.message}`) })
    }
    return () => { view.abort(); owner.current?.abort() }
  }, [collector, sessionId, settings, ready])

  async function refresh() {
    owner.current?.abort() // An older GET/manual response must not replace this one.
    const view = new AbortController()
    owner.current = view
    setBusy(true); setStatus(t('正在绕过缓存并测试…', 'Testing with caches bypassed…'))
    try {
      const snapshot = await collector.refresh(true, view.signal)
      if (view.signal.aborted || !snapshot) return
      setPreview(formatEnvironment(snapshot, settings) || t('当前未注入任何内容', 'No environment context is currently injected'))
      const notes = [...Object.values(snapshot.errors ?? {}), ...Object.values(snapshot.warnings ?? {})]
      const mode = sessionId ? t('会话已刷新', 'Session refreshed') : t('仅本机预览', 'Local preview only')
      setStatus(notes.length ? `${mode}: ${notes.join(zh ? '；' : '; ')}` : mode)
    } catch (error) {
      if (!view.signal.aborted) setStatus(`${t('刷新失败', 'Refresh failed')}: ${String((error as Error).message || error)}`)
    } finally {
      if (!view.signal.aborted) setBusy(false)
    }
  }
  return <>
    <h3>{t('动态格式预览', 'Live Injection Preview')}</h3>
    <pre style={{ whiteSpace: 'pre-wrap', padding: 12, background: 'var(--dsw-alias-background-l2,#eee)', borderRadius: 8 }}>{preview}</pre>
    <div role="status">{status}</div>
    <button type="button" disabled={busy || !ready} onClick={() => { void refresh() }}>
      {busy ? t('正在测试…', 'Testing…') : t('立即测试并强制刷新', 'Test now and force refresh')}
    </button>
  </>
}
