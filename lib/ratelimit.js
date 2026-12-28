const hits = new Map()
export const isLimited = (key, max, windowMs) => (hits.get(key) || []).filter(t => Date.now() - t < windowMs).length >= max

export function rateLimit(key, max, windowMs) {
  const now = Date.now()
  const recent = (hits.get(key) || []).filter(t => now - t < windowMs)
  if (recent.length >= max) return false
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) for (const k of hits.keys()) { hits.delete(k); if (hits.size <= 4000) break }
  return true
}
