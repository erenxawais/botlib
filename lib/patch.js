// Fix for Baileys 7.3.1 dropping healthy connections (408 "Connection was lost") after the
// process was paused, which phones do often. Upstream: github.com/WhiskeySockets/Baileys/pull/3385
// Remove this file once a Baileys release includes that fix.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const MARK = '/* awais-keepalive */'

export function patchBaileys() {
  const file = fileURLToPath(new URL('./Socket/socket.js', import.meta.resolve('baileys')))
  let src = fs.readFileSync(file, 'utf8')
  if (src.includes(MARK)) return true

  const tick = /(keepAliveReq = setInterval\(\(\) => \{)/
  const fail = /if \(generation === keepAliveGeneration && !closed\) \{\s*void onConnectionEnd\(new Boom\('Connection was lost', \{ statusCode: DisconnectReason\.connectionLost \}\), 'transport'\);\s*\}/
  if (!tick.test(src) || !fail.test(src)) {
    console.warn('Keep-alive patch not applied: this Baileys version is different.')
    return false
  }
  src = src
    .replace(tick, `${MARK} let lastTick = Date.now();
        $1
            const late = Date.now() - lastTick > keepAliveIntervalMs + 3000;
            lastTick = Date.now();
            if (late) lastDateRecv = new Date(); // we were asleep: ping again before judging`)
    .replace(fail, `setTimeout(() => {
                        // read what arrived during a pause before deciding the link is dead
                        const silent = !lastDateRecv || Date.now() - lastDateRecv.getTime() > 10000;
                        if (generation === keepAliveGeneration && !closed && silent) {
                            void onConnectionEnd(new Boom('Connection was lost', { statusCode: DisconnectReason.connectionLost }), 'transport');
                        }
                    }, 2000);`)
  fs.writeFileSync(file, src)
  return true
}
