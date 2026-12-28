// Safe arithmetic parser (no eval)
import { UserError } from './util.js'

export function calculate(input) {
  const s = String(input).replace(/\s+/g, '').replace(/×/g, '*').replace(/÷/g, '/')
  if (s.length > 200) throw new UserError('Expression too long.')
  let i = 0, depth = 0
  const bad = () => { throw new UserError('Invalid expression.') }
  const eat = c => (s[i] === c ? (i++, true) : false)
  const expr = () => { let v = term(); for (;;) { if (eat('+')) v += term(); else if (eat('-')) v -= term(); else return v } }
  const term = () => { let v = unary(); for (;;) { if (eat('*')) v *= unary(); else if (eat('/')) v /= unary(); else if (eat('%')) v %= unary(); else return v } }
  const unary = () => {
    if (++depth > 60) bad()
    const v = eat('-') ? -unary() : eat('+') ? unary() : power()
    depth--
    return v
  }
  const power = () => { const v = atom(); return eat('^') ? v ** unary() : v }
  const atom = () => {
    if (eat('(')) { const v = expr(); if (!eat(')')) bad(); return v }
    const m = s.slice(i).match(/^(\d+(\.\d*)?|\.\d+)/)
    if (!m) bad()
    i += m[0].length
    return Number(m[0])
  }
  const v = expr()
  if (i !== s.length || !Number.isFinite(v)) bad()
  return Number(v.toPrecision(12))
}
