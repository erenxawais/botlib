// Tiny hash store: Upstash Redis (REST) when configured, otherwise files in ./data
import fs from 'node:fs/promises'
import path from 'node:path'
import config from '#config'

const DATA = config.dataDir
const P = 'axmd:'

async function redis(commands) {
  let lastErr
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(`${config.upstashUrl}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.upstashToken}` },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(15000)
      })
      if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`)
      const out = await res.json()
      return out.map(r => { if (r.error) throw new Error(r.error); return r.result })
    } catch (e) {
      lastErr = e
      await new Promise(r => setTimeout(r, 500 * (i + 1)))
    }
  }
  throw lastErr
}

const remote = {
  kind: 'upstash',
  async hmget(h, fields) {
    if (!fields.length) return []
    const [r] = await redis([['HMGET', P + h, ...fields]])
    return r
  },
  async hset(h, obj) {
    const flat = Object.entries(obj).flat()
    if (flat.length) await redis([['HSET', P + h, ...flat]])
  },
  async hdel(h, fields) {
    if (fields.length) await redis([['HDEL', P + h, ...fields]])
  },
  async hgetall(h) {
    const [r] = await redis([['HGETALL', P + h]])
    const out = {}
    for (let i = 0; i < (r?.length || 0); i += 2) out[r[i]] = r[i + 1]
    return out
  },
  async del(h) { await redis([['DEL', P + h]]) }
}

const safe = s => encodeURIComponent(s).replace(/\*/g, '%2A').replace(/\./g, '%2E')
const dir = h => path.join(DATA, safe(h))
const file = (h, f) => path.join(dir(h), safe(f))

let seq = 0
const local = {
  kind: 'file',
  async hmget(h, fields) {
    return Promise.all(fields.map(f => fs.readFile(file(h, f), 'utf8').catch(() => null)))
  },
  async hset(h, obj) {
    await fs.mkdir(dir(h), { recursive: true })
    await Promise.all(Object.entries(obj).map(async ([f, v]) => {
      const tmp = `${file(h, f)}~${process.pid}.${seq++}`
      await fs.writeFile(tmp, String(v))
      await fs.rename(tmp, file(h, f))
    }))
  },
  async hdel(h, fields) {
    await Promise.all(fields.map(f => fs.rm(file(h, f), { force: true })))
  },
  async hgetall(h) {
    const names = await fs.readdir(dir(h)).catch(() => [])
    const out = {}
    for (const n of names) {
      if (n.includes('~')) continue
      out[decodeURIComponent(n)] = await fs.readFile(path.join(dir(h), n), 'utf8')
    }
    return out
  },
  async del(h) { await fs.rm(dir(h), { recursive: true, force: true }) }
}

const kv = config.upstashUrl && config.upstashToken ? remote : local

export const getJSON = async (h, f, fallback) => {
  const [v] = await kv.hmget(h, [f])
  if (v == null) return fallback
  try { return JSON.parse(v) } catch { return fallback }
}
export const setJSON = (h, f, value) => kv.hset(h, { [f]: JSON.stringify(value) })
export default kv
