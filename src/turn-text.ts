import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'

/** Reuse a complete contribution for a scope + explicit execution-turn signal. */
export function createTurnTextCache() {
  const scopes = new WeakMap<object, WeakMap<AbortSignal, { revision: string; text: string }>>()
  return (assembly: AssembleContext, revision: string, compose: () => string): string => {
    const { scope, signal } = assembly
    // Previews/older hosts without turn identity remain live, never globally cached.
    if (!scope || typeof scope !== 'object' || !signal) return compose()
    let turns = scopes.get(scope)
    if (!turns) {
      turns = new WeakMap()
      scopes.set(scope, turns)
    }
    const cached = turns.get(signal)
    if (cached?.revision === revision) return cached.text
    const text = compose()
    turns.set(signal, { revision, text })
    // Returning '' only on later steps would withdraw the context, not deduplicate it.
    return text
  }
}
