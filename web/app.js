const $ = id => document.getElementById(id)
const form = $('pair'), select = $('server'), button = form.querySelector('button[type=submit]'), msg = $('msg'), codeBox = $('code')
let servers = []

const say = (text, error) => { msg.textContent = text; msg.className = error ? 'error' : '' }

function pickServer() {
  const s = servers.find(x => String(x.id) === select.value)
  $('keyRow').hidden = !s?.paid
  const notice = s?.maintenance ? 'Pairing is paused for maintenance.' : s?.notice
  $('notice').textContent = notice || ''
  $('notice').hidden = !notice
}

async function load() {
  try {
    const data = await (await fetch('/api/servers')).json()
    servers = data.servers.filter(s => s.online)
    select.replaceChildren(...servers.map(s => {
      const o = new Option(`${s.name} (${s.active}/${s.max})${s.active >= s.max ? ' full' : ''}`, s.id)
      o.disabled = s.active >= s.max
      return o
    }))
    if (!servers.length) throw new Error()
    select.disabled = false
    pickServer()
  } catch {
    select.replaceChildren(new Option('No server online'))
    say('No bot server is online right now. Please try again shortly.', true)
  }
}

select.addEventListener('change', pickServer)
form.addEventListener('submit', async e => {
  e.preventDefault()
  const number = $('number').value.replace(/\D/g, '')
  if (number.length < 8 || number.startsWith('0')) return say('Use your country code, for example 923001234567.', true)
  if (!$('agree').checked) return say('Please tick the box to confirm this is your number.', true)
  button.disabled = true
  codeBox.hidden = true
  say('Contacting WhatsApp, this can take up to 30 seconds…')
  try {
    const res = await fetch('/api/pair', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ server: select.value, number, key: $('key').value })
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error)
    codeBox.textContent = data.code
    codeBox.hidden = false
    say('Enter this code in WhatsApp within 3 minutes. Tap the code to copy it.')
  } catch (err) {
    say(err.message || 'Something went wrong. Try again.', true)
  } finally {
    button.disabled = false
  }
})
codeBox.addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(codeBox.textContent.replace(/-/g, '')); say('Copied.') }
  catch { say('Copy the code by hand.') }
})
load()
