// Access keys for PAID_MODE
import { randomBytes } from 'node:crypto'
import kv, { getJSON, setJSON } from './store.js'

export async function createKey(days) {
  const key = 'AXMD-' + randomBytes(8).toString('hex').toUpperCase()
  await setJSON('keys', key, { days, number: null, expires: null })
  return key
}
export const deleteKey = key => kv.hdel('keys', [key])
export async function listKeys() {
  return Object.entries(await kv.hgetall('keys')).map(([key, v]) => ({ key, ...JSON.parse(v) }))
}
// Returns expiry timestamp if the key may be used by this number, else null
export async function checkKey(key, number) {
  const k = await getJSON('keys', key, null)
  if (!k) return null
  if (k.number && k.number !== number) return null
  if (k.expires && k.expires < Date.now()) return null
  return k.expires || Date.now() + k.days * 864e5
}
// Called after the number actually links, so failed attempts don't burn a key
export async function claimKey(key, number) {
  const k = await getJSON('keys', key, null)
  if (!k || (k.number && k.number !== number)) return null
  k.number = number
  k.expires ||= Date.now() + k.days * 864e5
  await setJSON('keys', key, k)
  return k.expires
}
