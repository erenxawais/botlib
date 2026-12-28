const $ = id => document.getElementById(id)
let password = ''
const say = (t, error) => { $('msg').textContent = t; $('msg').className = error ? 'error' : '' }

async function call(body = {}) {
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-admin-password': password },
    body: JSON.stringify({ server: Number($('server').value) || 0, ...body })
  })
  const data = await res.json().catch(() => ({ error: 'No answer from server.' }))
  if (!res.ok) throw new Error(data.error)
  return data
}

function rows(target, list, cells, button, action) {
  target.replaceChildren(...list.map(item => {
    const tr = document.createElement('tr')
    for (const text of cells(item)) { const td = document.createElement('td'); td.textContent = text; tr.append(td) }
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = button
    b.onclick = () => confirm(`${button}?`) && run(action(item))
    const td = document.createElement('td')
    td.append(b)
    tr.append(td)
    return tr
  }))
}

async function load() {
  const d = await call()
  const count = d.servers || 1
  if ($('server').options.length !== count) $('server').replaceChildren(...Array.from({ length: count }, (_, i) => new Option(`Server ${i + 1}`, i)))
  $('stats').textContent = `${d.name}: ${d.active}/${d.max} users · ${d.commands} commands · ${d.memoryMB} MB · up ${Math.floor(d.uptime / 3600)}h ${Math.floor(d.uptime / 60) % 60}m`
  $('paidMode').checked = d.paid
  $('maintenance').checked = d.maintenance
  $('notice').value = d.notice
  rows($('sessions'), d.sessions, s => [s.number, s.status], 'Remove', s => ({ action: 'removeSession', id: s.id }))
  rows($('keys'), d.keys, k => [k.key, `${k.days}d`, k.number || 'unused'], 'Delete', k => ({ action: 'deleteKey', key: k.key }))
  $('panel').hidden = false
  $('login').hidden = true
}

async function run(body) {
  try {
    if (body) await call(body)
    await load()
    say(body ? 'Done.' : '')
  } catch (e) {
    say(e.message, true)
  }
}

$('login').onsubmit = e => { e.preventDefault(); password = $('password').value; run() }
$('refresh').onclick = () => run()
$('server').onchange = () => run()
$('save').onclick = () => run({ action: 'settings', paidMode: $('paidMode').checked, maintenance: $('maintenance').checked, notice: $('notice').value })
$('newKey').onclick = () => run({ action: 'createKey', days: $('days').value })
$('update').onclick = async () => {
  if (!confirm('Restart the server now? Users reconnect in about a minute.')) return
  try { await call({ action: 'update' }); say('Updating. Refresh in a minute.') } catch (e) { say(e.message, true) }
}
