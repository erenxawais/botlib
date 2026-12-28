import config from '#config'
import { getJSON, setJSON } from './store.js'

export const DEFAULTS = {
  mode: 'private', prefix: config.prefix, sudo: [],
  autoread: false, autotyping: false, autorecording: false, alwaysonline: false,
  autostatus: false, statusreact: false, statusemoji: '💙', autoreact: false,
  anticall: false, antidelete: false, chatbot: false, antipm: false, autobio: false,
  disabled: [], banned: [], filters: {}, notes: {}, reminders: []
}

const cache = new Map()

export async function getSettings(number) {
  let s = cache.get(number)
  if (!s) {
    cache.set(number, s = { ...DEFAULTS, ...await getJSON('settings', number, {}) })
    if (s.prefix.length > 1) s.prefix = DEFAULTS.prefix // repair values saved by the old PREFIX bug
  }
  return s
}
export const saveSettings = (number, s) => setJSON('settings', number, s)

export async function getGroup(number, jid) {
  const key = `g:${number}:${jid}`
  let g = cache.get(key)
  if (!g) cache.set(key, g = await getJSON(`groups:${number}`, jid, {}))
  return g
}
export const saveGroup = (number, jid, g) => setJSON(`groups:${number}`, jid, g)

export function forget(number) {
  for (const k of cache.keys()) if (k === number || k.startsWith(`g:${number}:`)) cache.delete(k)
}
