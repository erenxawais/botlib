// Settings the admin panel can change while the server is running
import config from '#config'
import { getJSON, setJSON } from './store.js'

export const runtime = { paidMode: config.paidMode, maintenance: false, notice: '' }
export async function loadRuntime() {
  Object.assign(runtime, await getJSON('runtime', 'state', {}))
}
export async function saveRuntime(changes) {
  Object.assign(runtime, changes)
  await setJSON('runtime', 'state', runtime)
}
