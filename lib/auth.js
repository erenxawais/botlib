// Baileys auth state stored in one hash per session, so it survives redeploys
import { BufferJSON, initAuthCreds, makeCacheableSignalKeyStore, proto } from 'baileys'
import kv from './store.js'

const enc = v => JSON.stringify(v, BufferJSON.replacer)
const dec = v => (v == null ? null : JSON.parse(v, BufferJSON.reviver))

export async function useStoreAuthState(number, logger) {
  const hash = `auth:${number}`
  const [raw] = await kv.hmget(hash, ['creds'])
  const creds = dec(raw) || initAuthCreds()

  const keys = {
    async get(type, ids) {
      const values = await kv.hmget(hash, ids.map(id => `${type}-${id}`))
      const out = {}
      ids.forEach((id, i) => {
        let v = dec(values[i])
        if (v && type === 'app-state-sync-key') v = proto.Message.AppStateSyncKeyData.fromObject(v)
        if (v) out[id] = v
      })
      return out
    },
    async set(data) {
      const set = {}
      const del = []
      for (const type in data) {
        for (const id in data[type]) {
          const v = data[type][id]
          if (v) set[`${type}-${id}`] = enc(v)
          else del.push(`${type}-${id}`)
        }
      }
      await Promise.all([kv.hset(hash, set), kv.hdel(hash, del)])
    }
  }

  return {
    state: { creds, keys: makeCacheableSignalKeyStore(keys, logger) },
    saveCreds: () => kv.hset(hash, { creds: enc(creds) })
  }
}
