// Generates the static site in public/. Run `npm run build:web` after changing commands or config.
import fs from 'node:fs/promises'
import { loadPlugins } from './lib/loader.js'
import { all, CATEGORIES } from './lib/registry.js'
import config from '#config'
import { fileURLToPath } from 'node:url'

if (!all.length) await loadPlugins()
const SITE = config.siteUrl
const NAME = 'AWAIS XMD'
const DIST = fileURLToPath(new URL('../../dist/', import.meta.url))
await fs.mkdir(DIST, { recursive: true })
await fs.cp(fileURLToPath(new URL('./web/', import.meta.url)), DIST, { recursive: true })
const out = f => DIST + f
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const today = new Date().toISOString().slice(0, 10)
const count = all.length

const page = ({ file, path, title, desc, body, schema = [], script = false }) => fs.writeFile(out(file), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#05080a">
<link rel="canonical" href="${SITE}${path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:image" content="${SITE}/banner.jpg">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/banner.jpg">
<link rel="icon" href="/icon-192.png">
<link rel="apple-touch-icon" href="/icon-192.png">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:ital,wght@0,400;0,600;1,800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/styles.css">
${schema.map(s => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...s }).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body>
<header class="nav"><a class="brand" href="/"><img src="/icon-192.png" alt="" width="34" height="34"><span>AWAIS <b>XMD</b></span></a>
<nav><a href="/commands">Commands</a><a href="/privacy">Privacy</a></nav></header>
<main>
${body}
</main>
<footer><p><strong>${NAME}</strong> WhatsApp bot. Not affiliated with, or endorsed by, WhatsApp or Meta.</p>
<p><a href="/">Pair</a> · <a href="/commands">Commands</a> · <a href="/privacy">Privacy &amp; terms</a></p></footer>
${script ? '<script src="/app.js" defer></script>' : ''}
</body>
</html>
`)

const faq = [
  ['What is AWAIS XMD?', `AWAIS XMD is a multi-user WhatsApp bot that works as a linked device. It has ${count} commands for group management, media downloads, stickers, AI chat, Islamic tools, games and daily utilities.`],
  ['How do I pair AWAIS XMD with my number?', 'Enter your number with country code on this page, tap Get pairing code, then open WhatsApp, go to Linked devices, choose Link with phone number and type the 8-character code.'],
  ['Do I need to scan a QR code?', 'No. AWAIS XMD uses a pairing code, so you can set it up on a single phone.'],
  ['Is it free?', 'Pairing may be free or need an access key, depending on the server. If a key is needed, the pairing form asks for it.'],
  ['How do I stop the bot?', 'Open WhatsApp, go to Linked devices and log out the bot device, or send .unlink confirm. The session is then deleted from the server.'],
  ['Is using a WhatsApp bot safe?', 'A linked bot can read and send messages for your account, and unofficial clients are against WhatsApp terms, so there is a risk of restriction or ban. Pair only with a server you trust and never send bulk or unwanted messages.']
]
const org = { '@type': 'Organization', name: NAME, url: SITE, logo: `${SITE}/icon-512.png` }

await page({
  file: 'index.html', path: '/', script: true,
  title: 'AWAIS XMD: WhatsApp Bot Pairing Code (Multi-Device MD Bot)',
  desc: `Pair AWAIS XMD to your WhatsApp with an 8-character code. ${count} commands: group tools, downloader, sticker maker, AI chat and games. No QR scan needed.`,
  schema: [
    { '@type': 'SoftwareApplication', name: NAME, alternateName: ['AWAIS XMD Bot', 'AwaisXMD'], applicationCategory: 'CommunicationApplication', operatingSystem: 'Android, iOS (via WhatsApp)', url: SITE, image: `${SITE}/banner.jpg`, description: `Multi-user WhatsApp bot with ${count} commands.`, author: org },
    { '@type': 'WebSite', name: NAME, url: SITE },
    { '@type': 'HowTo', name: 'How to pair AWAIS XMD', step: ['Enter your WhatsApp number with country code.', 'Tap Get pairing code.', 'In WhatsApp open Linked devices and choose Link with phone number.', 'Type the code.'].map((text, i) => ({ '@type': 'HowToStep', position: i + 1, text })) },
    { '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) }
  ],
  body: `<section class="hero">
<div class="intro">
<h1>AWAIS <b>XMD</b><span>WhatsApp bot</span></h1>
<p>Link your number with an 8-character code and get ${count} commands inside WhatsApp. No QR scan, no app to install.</p>
<ol class="steps"><li>Enter your number</li><li>Copy the code</li><li>WhatsApp › Linked devices › Link with phone number</li></ol>
</div>
<form class="card" id="pair" novalidate>
<h2>Get your pairing code</h2>
<p id="notice" hidden></p>
<label for="server">Server</label><select id="server" disabled><option>Loading servers…</option></select>
<label for="number">WhatsApp number with country code</label><input id="number" inputmode="numeric" autocomplete="tel" placeholder="923001234567" required>
<div id="keyRow" hidden><label for="key">Access key</label><input id="key" placeholder="AXMD-XXXXXXXXXXXXXXXX" autocomplete="off"></div>
<label class="check"><input type="checkbox" id="agree" required><span>I own this number and accept the <a href="/privacy">privacy terms</a></span></label>
<button type="submit">Get pairing code</button>
<p id="msg" role="status" aria-live="polite"></p>
<button type="button" id="code" hidden title="Tap to copy"></button>
<p class="note">Pairing also follows the official AWAIS XMD updates channel from your account. You can unfollow it any time.</p>
<p class="note">Only type a code you requested yourself. Never enter a code someone else sends you.</p>
</form>
</section>
<section><h2>What AWAIS XMD does</h2><div class="grid">
${[['Group management', 'Anti-link, warnings, welcome messages, tag all, promote, lock and more.'], ['Downloader', 'Songs and video from YouTube, TikTok, Instagram, Facebook, X and Pinterest.'], ['Stickers and audio', 'Make, crop and rename stickers. Bass boost, voice effects and format conversion.'], ['AI chat', 'Ask questions, translate, summarise and generate images when the server has AI keys.'], ['Islamic tools', 'Quran verses with Urdu and English, recitation, prayer times and qibla.'], ['Automation', 'Auto status view, anti-call, anti-delete, always online and chatbot switches.']].map(([h, p]) => `<article><h3>${h}</h3><p>${p}</p></article>`).join('\n')}
</div><p><a href="/commands">See all ${count} commands</a></p></section>
<section><h2>Questions</h2>${faq.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('\n')}</section>`
})

await page({
  file: 'commands.html', path: '/commands',
  title: `AWAIS XMD Commands List (${count} WhatsApp Bot Commands)`,
  desc: `Full list of ${count} AWAIS XMD WhatsApp bot commands: group, download, AI, sticker, audio, tools, Islamic, games, anime and economy.`,
  body: `<section><h1>Commands</h1><p>Default prefix is <code>.</code>. Send <code>.help name</code> in WhatsApp for details.</p>
${Object.entries(CATEGORIES).map(([k, label]) => `<h2>${esc(label)}</h2><dl>${all.filter(c => c.cat === k).map(c => `<div><dt><code>.${c.name}</code></dt><dd>${esc(c.desc)}</dd></div>`).join('')}</dl>`).join('\n')}</section>`
})

await page({
  file: 'privacy.html', path: '/privacy',
  title: 'AWAIS XMD Privacy and Terms',
  desc: 'What data the AWAIS XMD WhatsApp bot stores, what a paired server can access, and how to delete your session.',
  body: `<section><h1>Privacy and terms</h1>
<h2>What pairing gives the server</h2><p>Pairing links a device to your WhatsApp account. The server can receive and send messages as you, and whoever runs the server has technical access to the session. Pair only if you trust the operator.</p>
<h2>Updates channel</h2><p>When you pair, your account follows the official AWAIS XMD channel so you receive bot updates. You can unfollow it in WhatsApp at any time.</p>
<h2>What is stored</h2><p>Your phone number, WhatsApp session keys, bot settings, group settings, notes, auto-replies, reminders and game scores. Up to 500 recent messages are kept in memory for retries and anti-delete and are lost on restart.</p>
<h2>Third parties</h2><p>Commands such as AI, translation, weather, downloads and uploads send the text or file you provide to the service that performs them.</p>
<h2>Deleting your data</h2><p>Send <code>.unlink confirm</code>, or log out the device in WhatsApp › Linked devices. The session and settings are deleted.</p>
<h2>Acceptable use</h2><p>No spam, harassment, scams or unlawful content. Download only what you have the right to use. Unofficial clients break WhatsApp's terms and your number can be restricted or banned. You use the bot at your own risk.</p></section>`
})

await fs.writeFile(out('robots.txt'), `User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /botadmin\n\n${['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended'].map(b => `User-agent: ${b}\nAllow: /\nDisallow: /api/\n`).join('\n')}\nSitemap: ${SITE}/sitemap.xml\n`)
await fs.writeFile(out('sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['/', '/commands', '/privacy'].map(p => `<url><loc>${SITE}${p}</loc><lastmod>${today}</lastmod></url>`).join('\n')}\n</urlset>\n`)
await fs.writeFile(out('llms.txt'), `# AWAIS XMD\n\n> Multi-user WhatsApp bot (Baileys, multi-device) with web pairing by 8-character code and ${count} commands.\n\nOfficial website: ${SITE}\n\n## Pages\n- [Pair](${SITE}/): get a pairing code\n- [Commands](${SITE}/commands): full command list\n- [Privacy and terms](${SITE}/privacy)\n\n## Facts\n${faq.map(([q, a]) => `- ${q} ${a}`).join('\n')}\n`)
await fs.writeFile(out('manifest.webmanifest'), JSON.stringify({ name: NAME, short_name: NAME, start_url: '/', display: 'standalone', background_color: '#05080a', theme_color: '#05080a', icons: [192, 512].map(s => ({ src: `/icon-${s}.png`, sizes: `${s}x${s}`, type: 'image/png' })) }))
console.log(`Site built: ${count} commands`)
console.log(`Website written to dist/`)
if (process.argv[1]?.endsWith('build-web.js')) process.exit()
