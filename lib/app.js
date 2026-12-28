import express from 'express'
import { fileURLToPath } from 'node:url'
import { createHash, timingSafeEqual } from 'node:crypto'
import config from '#config'
import { loadPlugins } from './loader.js'
import { all } from './registry.js'
import { pair, PairError, sessions, restoreSessions, expireSessions, removeSession } from './sessions.js'
import { checkKey, createKey, deleteKey, listKeys } from './keys.js'
import { getJSON } from './store.js'
import { rateLimit, isLimited } from './ratelimit.js'
import { runtime, loadRuntime, saveRuntime } from './runtime.js'

const hash = s => createHash('sha256').update(String(s)).digest()
const same = (a, b) => !!b && timingSafeEqual(hash(a), hash(b))
const trusted = req => same(req.get('x-proxy-secret') || '', config.proxySecret)
const clientIp = req => (trusted(req) && req.get('x-client-ip')) || req.ip
const sessionId = number => hash(number).toString('hex').slice(0, 16)
const mask = n => `${n.slice(0, 4)}***${n.slice(-3)}`

const status = () => ({
  id: 0, name: config.serverName, online: true, paid: runtime.paidMode, maintenance: runtime.maintenance,
  notice: runtime.notice, active: sessions.size, max: config.maxSessions, channel: config.channelLink
})

const admin = {
  overview: async () => ({
    ...status(), commands: all.length, uptime: Math.floor(process.uptime()), memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    sessions: [...sessions.values()].map(s => ({ id: sessionId(s.number), number: mask(s.number), status: s.status })),
    keys: await listKeys()
  }),
  removeSession: async ({ id }) => {
    const s = [...sessions.values()].find(x => sessionId(x.number) === id)
    if (!s) throw new PairError('Session not found.', 404)
    await s.sock?.logout().catch(() => {})
    await removeSession(s.number)
    return { done: true }
  },
  createKey: async ({ days }) => {
    const d = Number(days)
    if (!(d > 0 && d <= 3650)) throw new PairError('Days must be 1-3650.')
    return { key: await createKey(d) }
  },
  deleteKey: async ({ key }) => { await deleteKey(String(key)); return { done: true } },
  settings: async ({ paidMode, maintenance, notice }) => {
    await saveRuntime({ paidMode: !!paidMode, maintenance: !!maintenance, notice: String(notice || '').slice(0, 200) })
    return { done: true }
  },
  // exit code 100 tells index.js to download the latest botcmd/botlib and start again
  update: async () => { setTimeout(() => process.exit(100), 500); return { done: true } }
}

export async function startServer() {
  await loadPlugins()
  await loadRuntime()
  console.log(`${all.length} commands loaded`)
  await import('../build-web.js').catch(e => console.error('website:', e.message))

  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use(express.json({ limit: '10kb' }))
  app.use(express.static(fileURLToPath(new URL('../../../dist', import.meta.url)), { extensions: ['html'] }))

  app.get(['/api/servers', '/api/status'], (req, res) => res.json(req.path.endsWith('servers') ? { servers: [status()] } : status()))

  app.post('/api/pair', async (req, res) => {
    try {
      if (runtime.maintenance) throw new PairError('Pairing is paused for maintenance. Try again later.', 503)
      const number = String(req.body?.number || '').replace(/\D/g, '')
      if (number.length < 8 || number.length > 15 || number.startsWith('0')) {
        throw new PairError('Enter your number with country code, without + or leading 0. Example: 923001234567')
      }
      if (!rateLimit(`ip:${clientIp(req)}`, 5, 600000) || !rateLimit(`num:${number}`, 3, 1800000)) {
        throw new PairError('Too many attempts. Please try again later.', 429)
      }
      const pending = {}
      if (runtime.paidMode && number !== config.ownerNumber) {
        const key = String(req.body?.key || '').trim().toUpperCase()
        if (!key || !await checkKey(key, number)) throw new PairError('A valid access key is required.', 402)
        pending.key = key
      }
      res.json({ code: await pair(number, pending) })
    } catch (e) {
      if (!(e instanceof PairError)) console.error('pair:', e.message)
      res.status(e.status || 500).json({ error: e instanceof PairError ? e.message : 'Server error' })
    }
  })

  app.post('/api/admin', async (req, res) => {
    try {
      if (config.adminPassword.length < 8) throw new PairError('Set ADMIN_PASSWORD (8+ characters) on the bot server.', 503)
      const who = `admin:${clientIp(req)}`
      if (isLimited(who, 5, 900000)) throw new PairError('Too many wrong passwords. Wait 15 minutes.', 429)
      if (!same(req.get('x-admin-password') || '', config.adminPassword)) {
        rateLimit(who, 5, 900000)
        throw new PairError('Wrong password.', 401)
      }
      const action = String(req.body?.action || 'overview')
      if (!Object.hasOwn(admin, action)) throw new PairError('Unknown action.')
      res.json(await admin[action](req.body || {}))
    } catch (e) {
      if (!(e instanceof PairError)) console.error('admin:', e.message)
      res.status(e.status || 500).json({ error: e instanceof PairError ? e.message : 'Server error' })
    }
  })

  app.listen(config.port, async err => {
    if (err) {
      console.error(err.code === 'EADDRINUSE'
        ? `Port ${config.port} is busy: another copy is running. Stop it with:  pkill -f "node index.js"`
        : err.message)
      process.exit(1)
    }
    console.log(`${config.botName} running on http://localhost:${config.port}`)
    try {
      await restoreSessions()
      const n = config.ownerNumber
      if (n && !sessions.has(n) && !await getJSON('sessions', n, null)) {
        const code = await pair(n)
        console.log(`\n  PAIRING CODE for ${n}:  ${code}\n  WhatsApp › Linked devices › Link with phone number\n`)
      }
    } catch (e) {
      console.error('startup:', e.message)
    }
  })

  setInterval(() => expireSessions().catch(e => console.error(e.message)), 36e5).unref()
  if (config.keepAliveUrl) setInterval(() => fetch(config.keepAliveUrl).catch(() => {}), 6e5).unref()
}
