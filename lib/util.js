import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import webp from 'node-webpmux'
import config from '#config'

export const num = jid => String(jid || '').split('@')[0].split(':')[0]
export const pick = a => a[Math.floor(Math.random() * a.length)]
export const BANNER = fileURLToPath(new URL('../assets/banner.jpg', import.meta.url))
export const LOGO = fileURLToPath(new URL('../assets/logo.jpg', import.meta.url))

export class UserError extends Error { constructor(m) { super(m); this.expose = true } }
export const need = (value, usage) => { if (!value) throw new UserError(usage); return value }

// Shows messages as coming from your channel (only when CHANNEL_JIDS is set)
export function fancyContext() {
  const jid = config.channelJids[0]
  if (!jid) return undefined
  return { forwardingScore: 1, isForwarded: true, forwardedNewsletterMessageInfo: { newsletterJid: jid, newsletterName: config.botName, serverMessageId: 100 } }
}

export async function getJSON(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), ...opts, headers: { 'user-agent': 'AWAIS-XMD/1.0', ...opts.headers } })
  if (!res.ok) throw new UserError(`Service unavailable (${res.status}). Try again later.`)
  return res.json()
}
export async function getBuffer(url, opts = {}) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000), ...opts, headers: { 'user-agent': 'AWAIS-XMD/1.0', ...opts.headers } })
  if (!res.ok) throw new UserError(`Download failed (${res.status}).`)
  if (Number(res.headers.get('content-length')) > 50e6) throw new UserError('File too large.')
  return Buffer.from(await res.arrayBuffer())
}

export function run(bin, args, { timeout = 120000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout)
    p.stdout.on('data', d => { if (out.length < 2e6) out += d })
    p.stderr.on('data', d => { err = (err + d).slice(-2000) })
    p.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new UserError(`${bin} is not installed on this server.`) : e) })
    p.on('close', code => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `${bin} failed`)) })
  })
}

export async function withTmp(fn) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'axmd-'))
  try { return await fn(dir) } finally { await fs.rm(dir, { recursive: true, force: true }) }
}

// buffer in -> ffmpeg -> buffer out
export function ffmpeg(input, args, ext) {
  return withTmp(async dir => {
    const inFile = path.join(dir, 'in')
    const outFile = path.join(dir, `out.${ext}`)
    await fs.writeFile(inFile, input)
    // only local files may be opened, so a crafted playlist cannot make the server fetch URLs
    await run('ffmpeg', ['-y', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe', '-i', inFile, ...args, outFile])
    return fs.readFile(outFile)
  })
}

export async function toSticker(buffer, { video = false, pack = config.botName, author = config.ownerName, mode = 'fit' } = {}) {
  const shape = mode === 'crop'
    ? 'crop=min(iw\\,ih):min(iw\\,ih),scale=512:512'
    : 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:-1:-1:color=#00000000'
  const circle = mode === 'circle'
    ? "crop=min(iw\\,ih):min(iw\\,ih),scale=512:512,format=rgba,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lte(hypot(X-256,Y-256),256),255,0)'"
    : shape
  const args = video
    ? ['-t', '6', '-vf', `${circle},fps=12`, '-loop', '0', '-an', '-c:v', 'libwebp', '-quality', '45']
    : ['-vf', circle, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '80']
  return tagSticker(await ffmpeg(buffer, args, 'webp'), pack, author)
}

export async function tagSticker(buffer, pack, author) {
  const img = new webp.Image()
  await img.load(buffer)
  const json = Buffer.from(JSON.stringify({ 'sticker-pack-id': randomBytes(8).toString('hex'), 'sticker-pack-name': pack, 'sticker-pack-publisher': author, emojis: ['💙'] }))
  const head = Buffer.from([0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x41, 0x57, 7, 0, 0, 0, 0, 0, 0x16, 0, 0, 0])
  head.writeUIntLE(json.length, 14, 4)
  img.exif = Buffer.concat([head, json])
  return img.save(null)
}
