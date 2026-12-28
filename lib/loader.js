// Loads base.js, every file under plugins/, then aliases.js from the botcmd repo
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('../../botcmd/', import.meta.url))

export async function loadPlugins() {
  const files = (await fs.readdir(path.join(ROOT, 'plugins'), { recursive: true })).filter(f => f.endsWith('.js')).sort()
  for (const file of [...files.map(f => path.join('plugins', f)), 'base.js', 'aliases.js']) {
    try {
      await import(pathToFileURL(path.join(ROOT, file)))
    } catch (e) {
      console.error(`Could not load ${file}: ${e.message}`) // one bad file must not stop the bot
    }
  }
}
