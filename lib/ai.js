import config from '#config'
import { getJSON, UserError } from './util.js'

export const aiReady = () => !!(config.geminiKey || config.groqKey)

export async function askAI(prompt, system = '', provider) {
  const sys = `You are ${config.botName}, a helpful WhatsApp assistant. Keep answers concise. ${system}`
  const use = provider || (config.geminiKey ? 'gemini' : 'groq')
  if (use === 'gemini' && config.geminiKey) {
    const data = await getJSON(`https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': config.geminiKey },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ parts: [{ text: prompt.slice(0, 8000) }] }] }),
      signal: AbortSignal.timeout(60000)
    })
    return data.candidates?.[0]?.content?.parts?.map(p => p.text).join('').trim() || 'No answer.'
  }
  if (use === 'groq' && config.groqKey) {
    const data = await getJSON('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.groqKey}` },
      body: JSON.stringify({ model: config.groqModel, messages: [{ role: 'system', content: sys }, { role: 'user', content: prompt.slice(0, 8000) }] }),
      signal: AbortSignal.timeout(60000)
    })
    return data.choices?.[0]?.message?.content?.trim() || 'No answer.'
  }
  throw new UserError('AI is not set up. The server owner must add GEMINI_API_KEY or GROQ_API_KEY.')
}
