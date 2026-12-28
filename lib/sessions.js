// Multi-user session manager: one Baileys socket per paired number
import makeWASocket, { Browsers, DisconnectReason, fetchLatestBaileysVersion } from 'baileys'
import pino from 'pino'
import config from '#config'
import kv, { getJSON, setJSON } from './store.js'
import { useStoreAuthState } from './auth.js'
import { forget } from './settings.js'
import { claimKey } from './keys.js'
import { runtime } from './runtime.js'
import { attachHandlers } from './handler.js'

const logger = pino({ level: process.env.LOG_LEVEL || 'silent' })
export const sessions = new Map() // number -> session
const log = (n, ...a) => console.log(`[${n.slice(0, 4)}***${n.slice(-3)}]`, ...a)

let versionCache
async function waVersion() {
  if (!versionCache || Date.now() - versionCache.at > 36e5) {
    const { version } = await fetchLatestBaileysVersion().catch(() => ({}))
    versionCache = { version, at: Date.now() }
  }
  return versionCache.version
}

async function connect(s) {
  if (s.dead) return
  const { state, saveCreds } = await useStoreAuthState(s.number, logger)
  const version = await waVersion()
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger,
    browser: Browsers.ubuntu('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    shouldSyncHistoryMessage: () => false, // skip old chats: faster start, less memory
    cachedGroupMetadata: async jid => s.groups.get(jid), // no extra request on every group reply
    emitOwnEvents: false, // the bot's own replies must never be read as commands
    getMessage: async key => s.messages.get(key.id)?.message || undefined
  })
  s.sock = sock
  sock.ev.on('creds.update', saveCreds)
  attachHandlers(sock, s)
  sock.ev.on('groups.update', updates => updates.forEach(u => s.groups.delete(u.id)))
  sock.ev.on('group-participants.update', u => s.groups.delete(u.id))

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr, isNewLogin }) => {
    try {
      if (isNewLogin) clearTimeout(s.pairTimer) // code accepted, do not expire
      // "qr" means the server is ready to accept a pairing request
      if (qr && s.onReady) {
        const ready = s.onReady
        s.onReady = null
        ready.resolve(sock)
      }
      if (connection === 'open') {
        s.status = 'online'
        s.openedAt = Date.now()
        s.retries = 0
        clearTimeout(s.pairTimer)
        log(s.number, 'connected')
        await onFirstOpen(s)
      }
      if (connection === 'close') {
        if (s.sock !== sock || s.dead) return
        const code = lastDisconnect?.error?.output?.statusCode
        s.status = 'offline'
        log(s.number, `disconnected (${code || '?'}): ${lastDisconnect?.error?.message || 'unknown'}`)
        if (code === DisconnectReason.loggedOut || code === DisconnectReason.forbidden) {
          log(s.number, `removed by WhatsApp (${code})`)
          return removeSession(s.number)
        }
        if (code === DisconnectReason.connectionReplaced) return log(s.number, 'opened elsewhere, not reconnecting')
        if (!sock.authState.creds.registered && !sock.authState.creds.account && code !== DisconnectReason.restartRequired) return removeSession(s.number)
        // a link that was healthy reconnects at once, a failing one backs off
        const healthy = s.openedAt && Date.now() - s.openedAt > 10000
        s.openedAt = 0
        const wait = code === DisconnectReason.restartRequired || healthy ? 500 : Math.min(60000, 2000 * 2 ** s.retries++)
        s.reconnect = setTimeout(() => connect(s).catch(e => log(s.number, e.message)), wait)
      }
    } catch (e) {
      log(s.number, 'connection handler:', e.message)
    }
  })
}

async function onFirstOpen(s) {
  const meta = await getJSON('sessions', s.number, null)
  if (meta?.welcomed) return
  // the official updates channel (stated on the pairing page); unfollowing later is respected
  for (const jid of config.channelJids) await s.sock.newsletterFollow(jid).catch(e => log(s.number, 'channel:', e.message))
  const next = { since: Date.now(), welcomed: true, ...s.pending }
  if (next.key) {
    next.expires = await claimKey(next.key, s.number)
    if (!next.expires) { // key was used by another number in the meantime
      await s.sock.logout().catch(() => {})
      return removeSession(s.number)
    }
  }
  await setJSON('sessions', s.number, next)
  const me = s.sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net'
  await s.sock.sendMessage(me, {
    text: `✅ *${config.botName} connected!*\n\nSend *${config.prefix}menu* to see all commands.\n` +
      `Mode is *private* (only you). Use *${config.prefix}mode public* to let others use it.\n\n` +
      `📢 You now follow the official updates channel. You can unfollow it any time.\n` +
      `To disconnect at any time: WhatsApp › Linked devices › log out this device.\n🌐 ${config.siteUrl}`
  }).catch(() => {})
}

function newSession(number) {
  const s = { number, status: 'connecting', retries: 0, messages: new Map(), groups: new Map(), started: Date.now() }
  sessions.set(number, s)
  return s
}

export async function removeSession(number) {
  const s = sessions.get(number)
  if (s) {
    s.dead = true
    clearTimeout(s.reconnect)
    clearTimeout(s.pairTimer)
    s.onReady?.reject(new Error('Session closed, please try again'))
    s.sock?.end?.(undefined)
    sessions.delete(number)
  }
  forget(number)
  await Promise.all([
    kv.del(`auth:${number}`), kv.del(`groups:${number}`), kv.del(`eco:${number}`),
    kv.hdel('sessions', [number]), kv.hdel('settings', [number])
  ])
}

export class PairError extends Error {
  constructor(message, status = 400) { super(message); this.status = status }
}

export async function pair(number, pending = {}) {
  // Never overwrite a linked session: otherwise anyone who knows a number could kick its owner off
  if (await getJSON('sessions', number, null)) {
    throw new PairError('This number is already linked here. Log out the device in WhatsApp › Linked devices first.', 409)
  }
  if (sessions.has(number)) throw new PairError('A code is already pending for this number. Wait 3 minutes.', 429)
  if (sessions.size >= config.maxSessions) throw new PairError('This server is full. Choose another one.', 503)

  const s = newSession(number)
  s.pending = pending
  try {
    await kv.del(`auth:${number}`)
    const ready = new Promise((resolve, reject) => {
      s.onReady = { resolve, reject }
      setTimeout(() => reject(new Error('WhatsApp did not respond, try again')), 30000).unref()
    })
    await connect(s)
    const sock = await ready
    let code
    if (config.pairCode.length === 8) {
      code = await sock.requestPairingCode(number, config.pairCode).catch(e => log(number, 'custom code refused:', e.message))
    }
    code ||= await sock.requestPairingCode(number)
    s.pairTimer = setTimeout(() => { if (s.status !== 'online') removeSession(number) }, 180000)
    return code.match(/.{1,4}/g).join('-')
  } catch (e) {
    await removeSession(number)
    throw new PairError(e.message || 'Pairing failed', 502)
  }
}

export async function restoreSessions() {
  const saved = await kv.hgetall('sessions')
  const numbers = Object.keys(saved)
  console.log(`Restoring ${numbers.length} session(s) from ${kv.kind} storage`)
  for (const n of numbers) {
    connect(newSession(n)).catch(e => log(n, e.message))
    await new Promise(r => setTimeout(r, 1500))
  }
}

export async function expireSessions() {
  if (!runtime.paidMode) return
  for (const [number, raw] of Object.entries(await kv.hgetall('sessions'))) {
    const { expires } = JSON.parse(raw)
    if (expires && expires < Date.now()) {
      log(number, 'plan expired')
      await sessions.get(number)?.sock?.logout().catch(() => {})
      await removeSession(number)
    }
  }
}
