/** Accent- and case-insensitive text for matching. */
export const norm = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Picks one item by name: exact match first, then a unique partial match. Throws the message the GM sees. */
export function pickOne<T>(q: string, list: T[], name: (x: T) => string, what: string): T {
  const k = norm(q.trim())
  if (!k) throw new Error(`Informe ${what}. Opções: ${list.map(name).join(', ') || '(nenhuma)'}.`)
  const exact = list.filter((x) => norm(name(x)) === k)
  if (exact.length === 1) return exact[0]
  const m = list.filter((x) => norm(name(x)).includes(k))
  if (m.length === 1) return m[0]
  if (!m.length) throw new Error(`Nada encontrado para “${q.trim()}”. Opções: ${list.map(name).join(', ') || '(nenhuma)'}.`)
  throw new Error(`“${q.trim()}” combina com ${m.map(name).join(', ')}. Seja mais específico.`)
}
