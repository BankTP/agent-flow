// A question from an agent: the text, and the choices when it gave any. Used by the service and by the page.
export function parseAsk(attrs, body) {
  const o = []
  const q = body.replace(/<option\b([^>]*)>([\s\S]*?)(?:<\/option>|(?=<option\b)|$)/g, (_, a, text) => {
    const [t, ...d] = text.split('|').map(x => x.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim())
    if (t) o.push({ t, ...(d.length && { d: d.join(' | ') }), ...(/\brecommended\b/.test(a) && { r: 1 }) })
    return ''
  }).trim()
  if (o.length < 2) return { q: [q, ...o.map(x => x.t)].join('\n').trim() }
  return { q: q || 'Which one?', o, ...(/\bmany\b/.test(attrs) && { many: 1 }) }
}
