import { getContentType, jidNormalizedUser, normalizeMessageContent, downloadMediaMessage } from 'baileys'
import pino from 'pino'
import config from '#config'
import { commands } from './registry.js'
import { getSettings, getGroup, saveGroup } from './settings.js'
import { rateLimit } from './ratelimit.js'
import { askAI, aiReady } from './ai.js'
import { fancyContext, num } from './util.js'

const quiet = pino({ level: 'silent' })
const MEDIA = { imageMessage: 'image', videoMessage: 'video', audioMessage: 'audio', stickerMessage: 'sticker', documentMessage: 'document' }

export function textOf(content) {
  if (!content) return ''
  const flow = content.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson
  if (flow) { try { return JSON.parse(flow).id || '' } catch { return '' } }
  return content.conversation || content.extendedTextMessage?.text || content.imageMessage?.caption ||
    content.videoMessage?.caption || content.documentMessage?.caption || content.buttonsResponseMessage?.selectedButtonId ||
    content.listResponseMessage?.singleSelectReply?.selectedRowId || content.templateButtonReplyMessage?.selectedId || ''
}

// All ids a participant may be known by (WhatsApp uses both phone numbers and LIDs)
const idsOf = p => [p.id, p.lid, p.phoneNumber].filter(Boolean).map(jidNormalizedUser)

export function findParticipant(meta, ids) {
  const want = new Set(ids.filter(Boolean).map(jidNormalizedUser))
  return meta?.participants?.find(p => idsOf(p).some(i => want.has(i)))
}

const groupCache = new Map()
export async function groupMeta(sock, jid, fresh, s) {
  const hit = groupCache.get(sock.user.id + jid)
  if (!fresh && hit && Date.now() - hit.at < 60000) return hit.meta
  const meta = await sock.groupMetadata(jid)
  groupCache.set(sock.user.id + jid, { meta, at: Date.now() })
  s?.groups?.set(jid, meta)
  return meta
}

function mediaFrom(sock, content, key) {
  const type = getContentType(content)
  if (!MEDIA[type]) return null
  const node = content[type]
  return {
    kind: MEDIA[type],
    mime: node.mimetype || '',
    size: Number(node.fileLength || 0),
    animated: !!node.isAnimated,
    async download() {
      if (this.size > 50 * 1024 * 1024) throw new Error('File is larger than 50 MB')
      return downloadMediaMessage({ key, message: content }, 'buffer', {}, { logger: quiet, reuploadRequest: sock.updateMediaMessage })
    }
  }
}

export async function buildContext(sock, s, m) {
  const content = normalizeMessageContent(m.message)
  if (!content) return null
  const chat = m.key.remoteJid
  const isGroup = chat.endsWith('@g.us')
  const fromMe = !!m.key.fromMe
  const me = [sock.user.id, sock.user.lid].filter(Boolean).map(jidNormalizedUser)
  const sender = fromMe ? me[0] : jidNormalizedUser(isGroup ? m.key.participant : chat)
  const senderAlt = fromMe ? me[1] : (isGroup ? m.key.participantAlt : m.key.remoteJidAlt)
  const settings = await getSettings(s.number)
  const info = content[getContentType(content)]?.contextInfo

  let quoted = null
  if (info?.quotedMessage) {
    const q = normalizeMessageContent(info.quotedMessage)
    const qKey = {
      remoteJid: chat, id: info.stanzaId, participant: info.participant,
      fromMe: me.includes(jidNormalizedUser(info.participant || ''))
    }
    quoted = { key: qKey, sender: info.participant, text: textOf(q), media: mediaFrom(sock, q, qKey), raw: info.quotedMessage }
  }

  const senderNumbers = [sender, senderAlt].filter(Boolean).map(num)
  const isOwner = fromMe || senderNumbers.some(n => settings.sudo.includes(n))
  const ctx = {
    sock, session: s, m, chat, isGroup, fromMe, sender, senderAlt, settings, quoted, me,
    isOwner,
    isAdminBot: fromMe && s.number === config.ownerNumber,
    text: textOf(content).trim(),
    media: mediaFrom(sock, content, m.key),
    mentions: info?.mentionedJid || [],
    forwarded: !!info?.isForwarded,
    pushName: m.pushName || num(sender),
    reply: (text, extra = {}) => sock.sendMessage(chat, { text, ...extra }, { quoted: m }),
    send: (msg, opts = {}) => sock.sendMessage(chat, { contextInfo: fancyContext(), ...msg }, { quoted: m, ...opts }),
    react: emoji => sock.sendMessage(chat, { react: { text: emoji, key: m.key } })
  }
  return ctx
}

async function checkGroupRights(ctx, def) {
  if (def.group && !ctx.isGroup) return 'This command works only in groups.'
  if (!def.admin && !def.botAdmin) return
  ctx.meta = await groupMeta(ctx.sock, ctx.chat, true, ctx.session)
  if (def.admin && !ctx.isOwner && !findParticipant(ctx.meta, [ctx.sender, ctx.senderAlt])?.admin) return 'Only group admins can use this.'
  // "admin" commands run from your account, so group admin rights are needed for those that change the group
  if (def.botAdmin && !findParticipant(ctx.meta, ctx.me)?.admin) return 'Make the linked account a group admin first.'
}

async function moderate(ctx) {
  const g = await getGroup(ctx.session.number, ctx.chat)
  if (!g.antilink && !g.antibad && !g.antisticker && !g.antimedia && !g.antiforward && !g.antimention) return false
  const lower = ctx.text.toLowerCase()
  const link = g.antilink && /(https?:\/\/|www\.|chat\.whatsapp\.com\/|wa\.me\/)\S+/i.test(lower)
  const bad = g.antibad && (g.badwords || []).some(w => lower.split(/\W+/).includes(w))
  const blocked = (g.antisticker && ctx.media?.kind === 'sticker' && 'sticker') ||
    (g.antimedia && ['image', 'video', 'audio', 'document'].includes(ctx.media?.kind) && 'media') ||
    (g.antiforward && ctx.forwarded && 'forwarded message') ||
    (g.antimention && ctx.mentions.length > 5 && 'mass mention')
  if (!link && !bad && !blocked) return false
  const meta = await groupMeta(ctx.sock, ctx.chat)
  if (findParticipant(meta, [ctx.sender, ctx.senderAlt])?.admin) return false
  if (!findParticipant(meta, ctx.me)?.admin) return false
  await ctx.sock.sendMessage(ctx.chat, { delete: ctx.m.key })
  const action = link ? g.antilink : blocked ? 'delete' : 'warn'
  const tag = { mentions: [ctx.sender] }
  if (action === 'kick') {
    await ctx.sock.groupParticipantsUpdate(ctx.chat, [ctx.sender], 'remove')
  } else if (action === 'warn') {
    g.warns ||= {}
    const n = g.warns[ctx.sender] = (g.warns[ctx.sender] || 0) + 1
    await ctx.sock.sendMessage(ctx.chat, { text: `⚠️ @${num(ctx.sender)} warning ${n}/3 (${link ? 'link' : 'bad word'})`, ...tag })
    if (n >= 3) {
      delete g.warns[ctx.sender]
      await ctx.sock.groupParticipantsUpdate(ctx.chat, [ctx.sender], 'remove')
    }
    await saveGroup(ctx.session.number, ctx.chat, g)
  }
  return true
}

export async function onMessage(sock, s, m) {
  if (!m.message || !m.key?.remoteJid) return
  const chat = m.key.remoteJid
  const settings = await getSettings(s.number)

  if (chat === 'status@broadcast') {
    if (m.key.fromMe || !settings.autostatus) return
    await sock.readMessages([m.key])
    if (settings.statusreact && m.key.participant) {
      await sock.sendMessage(chat, { react: { text: settings.statusemoji, key: m.key } },
        { statusJidList: [m.key.participant, jidNormalizedUser(sock.user.id)] })
    }
    return
  }
  if (chat.endsWith('@newsletter') || chat.endsWith('@broadcast')) return

  // Anti-delete: forward the original to the owner's own chat
  const proto = m.message.protocolMessage
  if (proto?.type === 0 && settings.antidelete && !m.key.fromMe) {
    const old = s.messages.get(proto.key?.id)
    if (old && !old.key.fromMe) {
      const self = jidNormalizedUser(sock.user.id)
      const who = old.key.participant || old.key.remoteJid
      await sock.sendMessage(self, { text: `🗑️ Deleted message from @${num(who)}`, mentions: [who] })
      await sock.sendMessage(self, { forward: old }).catch(() => {})
    }
    return
  }

  s.messages.set(m.key.id, m)
  if (s.messages.size > 500) s.messages.delete(s.messages.keys().next().value)

  const ctx = await buildContext(sock, s, m)
  if (!ctx) return

  if (!ctx.fromMe) {
    if (settings.autoread) await sock.readMessages([m.key])
    if (settings.autotyping) await sock.sendPresenceUpdate('composing', chat)
    else if (settings.autorecording) await sock.sendPresenceUpdate('recording', chat)
    if (settings.autoreact) await ctx.react(['❤️', '🔥', '👍', '😂', '💙', '✨'][Math.floor(Math.random() * 6)])
    if (ctx.isGroup) countMessage(s, ctx)
    if (ctx.isGroup && !ctx.isOwner && await moderate(ctx)) return
    if (settings.banned.includes(num(ctx.sender)) || settings.banned.includes(num(ctx.senderAlt))) return
  }
  for (const fn of watchers) if (await fn(ctx)) return
  if (!ctx.text) return

  const prefix = settings.prefix
  if (!ctx.text.startsWith(prefix)) return passive(ctx)

  const body = ctx.text.slice(prefix.length).trim()
  const name = body.split(/\s+/)[0]?.toLowerCase()
  const def = commands.get(name)
  if (!def) return
  if (settings.disabled.includes(def.name) && !ctx.isOwner) return
  if (!ctx.isOwner) {
    if (settings.mode !== 'public' || def.owner) return
    if (!rateLimit(`cmd:${s.number}:${ctx.sender}`, 8, 20000)) return
  }
  ctx.command = name
  ctx.prefix = prefix
  ctx.q = body.slice(name.length).trim()
  ctx.args = ctx.q ? ctx.q.split(/\s+/) : []

  try {
    const problem = await checkGroupRights(ctx, def)
    if (problem) return await ctx.reply(`❌ ${problem}`)
    await def.run(ctx)
  } catch (e) {
    console.error(`cmd ${name}:`, e.message)
    await ctx.reply(`❌ ${e.expose ? e.message : 'Command failed: ' + String(e.message).slice(0, 200)}`).catch(() => {})
  }
}

// Runs for every message before commands (AFK, private message guard)
const watchers = []
export const onAny = fn => watchers.push(fn)

function countMessage(s, ctx) {
  s.counts ||= new Map()
  if (!s.counts.has(ctx.chat)) s.counts.set(ctx.chat, new Map())
  const c = s.counts.get(ctx.chat)
  c.set(ctx.sender, (c.get(ctx.sender) || 0) + 1)
}

// Non-command text: game answers, then the optional chatbot
const listeners = []
export const onText = fn => listeners.push(fn)

async function passive(ctx) {
  for (const fn of listeners) if (await fn(ctx)) return
  if (!ctx.settings.chatbot || ctx.fromMe || !aiReady()) return
  const mentioned = ctx.mentions.some(j => ctx.me.includes(jidNormalizedUser(j))) ||
    ctx.me.includes(jidNormalizedUser(ctx.quoted?.sender || ''))
  if (ctx.isGroup && !mentioned) return
  if (!rateLimit(`bot:${ctx.session.number}:${ctx.chat}`, 6, 60000)) return
  await ctx.reply(await askAI(ctx.text, 'Reply briefly and naturally, in the language of the message.'))
}

async function onParticipants(sock, s, { id, participants, action }) {
  if (action !== 'add' && action !== 'remove') return
  const g = await getGroup(s.number, id)
  const on = action === 'add' ? g.welcome : g.goodbye
  if (!on) return
  const meta = await groupMeta(sock, id, true)
  for (const p of participants) {
    const jid = typeof p === 'string' ? p : p.id
    const template = action === 'add'
      ? g.welcomeText || '👋 Welcome @user to *@group*! You are member #@count.'
      : g.goodbyeText || '👋 Goodbye @user.'
    const text = template.replaceAll('@user', `@${num(jid)}`).replaceAll('@group', meta.subject)
      .replaceAll('@count', meta.participants.length)
    await sock.sendMessage(id, { text, mentions: [jid] })
  }
}

const openHooks = []
export const onOpen = fn => openHooks.push(fn)

export function attachHandlers(sock, s) {
  const guard = (label, fn) => async (...a) => { try { await fn(...a) } catch (e) { console.error(label, e.message) } }
  // keep what we send, so WhatsApp can ask for it again if a device could not decrypt it
  const send = sock.sendMessage?.bind(sock)
  if (send) sock.sendMessage = async (...args) => {
    const sent = await send(...args).catch(async e => {
      // the link dropped before the reply left: wait for the new connection and send it there
      if (!/Connection Closed/i.test(e.message)) throw e
      for (let i = 0; i < 40; i++) {
        await new Promise(r => setTimeout(r, 500))
        if (s.sock !== sock && s.status === 'online') return s.sock.sendMessage(...args)
      }
      throw e
    })
    if (sent?.message) s.messages.set(sent.key.id, sent)
    return sent
  }
  s.seen ||= new Set()
  // "notify" = live, "append" = queued while we were reconnecting. Both can hold commands.
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const m of messages) {
      if (Number(m.messageTimestamp) * 1000 < Date.now() - 120000) continue
      const id = `${m.key.remoteJid}:${m.key.id}`
      if (!m.message || s.seen.has(id)) continue
      s.seen.add(id)
      if (s.seen.size > 1000) s.seen.delete(s.seen.values().next().value)
      guard('message:', onMessage)(sock, s, m)
    }
  })
  sock.ev.on('group-participants.update', guard('participants:', ev => onParticipants(sock, s, ev)))
  sock.ev.on('call', guard('call:', async calls => {
    const settings = await getSettings(s.number)
    if (!settings.anticall) return
    for (const c of calls) {
      if (c.status !== 'offer') continue
      await sock.rejectCall(c.id, c.from)
      await sock.sendMessage(c.from, { text: '📵 Calls are not accepted on this number. Please send a message.' })
    }
  }))
  sock.ev.on('connection.update', guard('presence:', async ({ connection }) => {
    if (connection !== 'open') return
    if ((await getSettings(s.number)).alwaysonline) await sock.sendPresenceUpdate('available')
    for (const fn of openHooks) await fn(sock, s)
  }))
}
