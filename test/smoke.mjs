// Offline test: fake socket, real command handlers
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'axmd-test-'))
process.env.UPSTASH_REDIS_REST_URL = ''
process.env.PREFIX = '/data/data/com.termux/files/usr' // as on Termux
process.env.OWNER_NUMBER = '923000000000'
const { loadPlugins } = await import('../lib/loader.js')
const { onMessage } = await import('../lib/handler.js')
const { all } = await import('../lib/registry.js')
const { calculate } = await import('../lib/calc.js')
const { useStoreAuthState } = await import('../lib/auth.js')
await loadPlugins()

const sent = []
const me = '923000000000@s.whatsapp.net'
const members = [{ id: me, admin: 'admin' }, { id: '923111111111@s.whatsapp.net' }]
const sock = new Proxy({
  user: { id: '923000000000:5@s.whatsapp.net' },
  sendMessage: async (jid, msg) => { sent.push({ jid, msg }); return { key: { id: 'x' } } },
  groupMetadata: async () => ({ subject: 'Test', participants: members })
}, { get: (t, p) => t[p] ?? (p === 'then' ? undefined : async () => []) })
const session = { number: '923000000000', messages: new Map() }

let id = 0
async function say(text, { fromMe = true, group = false, from = '923111111111@s.whatsapp.net' } = {}) {
  sent.length = 0
  const chat = group ? '1203000@g.us' : from
  await onMessage(sock, session, { key: { remoteJid: chat, fromMe, id: `m${id++}`, participant: group ? (fromMe ? me : from) : undefined }, message: { conversation: text }, messageTimestamp: Date.now() / 1000 })
  return sent.map(s => s.msg.text || s.msg.caption || '').join('\n')
}

assert.match(await say('.menu'), /AWAIS XMD[\s\S]*Owner & Settings[\s\S]*\.sticker[\s\S]*Converters/)
assert.match(await say('.menu all'), /\.sticker/)
assert.match(await say('.salam'), /alaikum/)
assert.match(await say('.ping'), /Pong/)
assert.match(await say('.calc 2+3*4'), /14/)
assert.equal(await say('.ping', { fromMe: false }), '', 'private mode ignores strangers')
await say('.mode public')
assert.match(await say('.ping', { fromMe: false }), /Pong/)
assert.equal(await say('.settings', { fromMe: false }), '', 'strangers cannot use owner commands')
assert.match(await say('.genkey', { fromMe: false }), /^$/)
assert.match(await say('.kick 923111111111', { group: true, fromMe: false, from: '923222222222@s.whatsapp.net' }), /admins/)
await say('.antilink delete', { group: true })
await say('join https://chat.whatsapp.com/abc', { group: true, fromMe: false })
assert.ok(sent.some(s => s.msg.delete), 'antilink deletes')
assert.match(await say('.ytmp4 http://127.0.0.1/x'), /Send a youtube\.com link/)
assert.match(await say('.daily'), /\+500/)
assert.match(await say('.daily'), /Wait/)
await say('.tictactoe')
assert.match(await say('5'), /⭕/)
for (const text of ['.fancy hi', '.morse sos', '.uuid', '.password', '.age 2000-01-01', '.time', '.botinfo', '.quote', '.hangman', '.users']) {
  const r = await say(text)
  assert.ok(r && !r.startsWith('❌'), `${text}: ${r}`)
}
await say('.qr hello'); assert.ok(sent[0].msg.image)
await say('.addnote wifi | 1234')
assert.match(await say('.note wifi'), /1234/)
await say('.filter salam | wa alaikum assalam', { group: true })
assert.match(await say('salam', { group: true, fromMe: false }), /alaikum/)
await say('.antisticker on', { group: true })
assert.match(await say('.km2mi 10'), /6\.21/)
await say('.ban 923111111111')
assert.equal(await say('.ping', { fromMe: false }), '', 'banned users are ignored')
await say('.unban 923111111111')
await say('.disablecmd ping')
assert.equal(await say('.ping', { fromMe: false }), '', 'disabled command')
await say('.enablecmd ping')

// every command must run without programming errors (web requests are stubbed out)
globalThis.fetch = async () => { throw new Error('offline') }
const broken = []
const realError = console.error
console.error = () => {}
for (const c of all) {
  if (c.cat === 'download') continue // these start yt-dlp
  for (const args of ['', ' 10 20 30', ' word']) {
    const r = await say(`.${c.name}${args}`, { group: true })
    if (/is not a function|is not defined|Cannot read|Cannot access|is not iterable|Invalid URL|undefined/i.test(r) && /Command failed/.test(r)) broken.push(`${c.name}${args}: ${r}`)
  }
  await say('.mode public'); await say('.setprefix .')
}
console.error = realError
assert.deepEqual(broken, [])
assert.throws(() => calculate('process.exit()'))

const a = await useStoreAuthState('111', { trace() {}, debug() {} })
await a.saveCreds()
await a.state.keys.set({ 'pre-key': { 1: { public: Buffer.from([1]), private: Buffer.from([2]) } } })
const b = await useStoreAuthState('111', { trace() {}, debug() {} })
assert.deepEqual(b.state.creds.noiseKey.public, Buffer.from(a.state.creds.noiseKey.public))
assert.ok((await b.state.keys.get('pre-key', ['1']))['1'])

// real event wiring: queued ("append") messages run once, old ones are skipped
const { attachHandlers } = await import('../lib/handler.js')
const { EventEmitter } = await import('node:events')
const ev = new EventEmitter()
const replies = []
const live = { ev, user: { id: '923000000000:5@s.whatsapp.net', lid: '555:5@lid' }, sendMessage: async (jid, msg) => { replies.push(msg.text); return { key: { id: 'r' } } } }
attachHandlers(live, { number: '923000000000', messages: new Map() })
const upsert = (mid, age, type) => ev.emit('messages.upsert', { type, messages: [{ key: { remoteJid: '555@lid', fromMe: true, id: mid }, message: { conversation: '.ping' }, messageTimestamp: Math.floor(Date.now() / 1000) - age }] })
upsert('q1', 5, 'append'); upsert('q1', 5, 'notify'); upsert('q2', 600, 'append')
await new Promise(r => setTimeout(r, 300))
assert.equal(replies.filter(t => /Pong/.test(t || '')).length, 1)

fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true })
console.log(`OK: ${all.length} commands loaded, tests passed`)
process.exit(0)
