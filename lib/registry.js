export const commands = new Map()
export const all = []

export function cmd(def) {
  for (const n of [def.name, ...(def.alias || [])]) {
    if (commands.has(n)) throw new Error(`Duplicate command: ${n}`)
    commands.set(n, def)
  }
  all.push(def)
}

// extra names for an existing command; ignored if the name is already taken
export function addAlias(name, aliases) {
  const def = commands.get(name)
  if (!def) throw new Error(`Alias target missing: ${name}`)
  for (const a of aliases) if (!commands.has(a)) { commands.set(a, def); (def.alias ||= []).push(a) }
}

export const CATEGORIES = {
  general: '🏠 General', owner: '👑 Owner & Settings', group: '👥 Group', download: '📥 Download',
  ai: '🤖 AI', sticker: '🖼️ Sticker & Image', audio: '🎧 Audio & Video', tools: '🛠️ Tools',
  search: '🔎 Search', islamic: '🕌 Islamic', fun: '🎉 Fun', games: '🎮 Games',
  anime: '🌸 Anime', economy: '💰 Economy',
  chat: '💬 Chat, Channel & Privacy', personal: '📝 Personal', convert: '📐 Converters'
}
