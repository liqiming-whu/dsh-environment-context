import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt'

interface TurnSample {
  revision: string
  generation: number
  pending: boolean
  text: string
}

/** Freeze full text per execution turn, except explicit settings changes and their first matching report. */
export function createTurnTextCache() {
  const scopes = new WeakMap<object, WeakMap<AbortSignal, TurnSample>>()
  return (assembly: AssembleContext, revision: string, generation: number, awaitingReplacement: boolean, hasReport: boolean, compose: () => string): string => {
    const { scope, signal } = assembly
    if (!scope || typeof scope !== 'object' || !signal) return compose()
    let turns = scopes.get(scope)
    if (!turns) {
      turns = new WeakMap()
      scopes.set(scope, turns)
    }
    const cached = turns.get(signal)
    if (cached?.revision === revision && cached.generation === generation && !(cached.pending && hasReport)) return cached.text
    const pending = !hasReport && (awaitingReplacement || (cached !== undefined && (cached.generation !== generation || cached.pending)))
    const text = compose()
    turns.set(signal, { revision, generation, pending, text })
    return text
  }
}
