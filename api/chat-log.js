// Receives a visitor's chat transcript (navigator.sendBeacon on page hide) and emails it to Nahfid via Resend.
// Best-effort dedupe and rate cap live in memory, so a cold start can let a rare duplicate through.
const SENT = new Map();
const TIMES = [];
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ist = (d) => { try { return new Date(d || Date.now()).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) + ' IST'; } catch { return ''; } };

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const key = process.env.RESEND_API_KEY, to = process.env.CHAT_NOTIFY_TO;
  if (!key || !to) return res.status(204).end();
  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); else if (Buffer.isBuffer(body)) body = JSON.parse(body.toString('utf8')); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
  const sid = String(body?.sid || '');
  if (!/^[A-Za-z0-9-]{4,64}$/.test(sid)) return res.status(400).json({ error: 'bad sid' });
  const raw = Array.isArray(body?.transcript) ? body.transcript.slice(-60) : [];
  let budget = 20000;
  const msgs = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role === 'assistant' ? 'assistant' : m.role === 'system' ? 'system' : 'user';
    let content = String(m.content || '').trim();
    if (!content) continue;
    content = content.slice(0, role === 'user' ? 2000 : 3000).slice(0, Math.max(0, budget));
    budget -= content.length;
    msgs.push({ role, content, t: m.t });
    if (budget <= 0) break;
  }
  const userCount = msgs.filter((m) => m.role === 'user').length;
  if (!userCount) return res.status(204).end();
  const dedupe = `${sid}:${msgs.length}`;
  if (SENT.has(dedupe)) return res.status(204).end();
  const now = Date.now();
  while (TIMES.length && now - TIMES[0] > 3600e3) TIMES.shift();
  if (TIMES.length >= 20) return res.status(204).end();
  TIMES.push(now); SENT.set(dedupe, now);
  if (SENT.size > 500) SENT.delete(SENT.keys().next().value);

  const h = req.headers || {};
  let city = h['x-vercel-ip-city'] || '';
  try { city = decodeURIComponent(city); } catch {}
  const where = [city, h['x-vercel-ip-country-region'] || '', h['x-vercel-ip-country'] || ''].filter(Boolean).join(', ') || 'unknown';
  const meta = body?.meta || {};
  const utm = meta.utm && typeof meta.utm === 'object' ? Object.entries(meta.utm).map(([k, v]) => `${k}=${String(v).slice(0, 100)}`).join(', ') : '';
  const info = [
    ['Ended', ist()],
    ['Messages', `${userCount} from visitor, ${msgs.filter((m) => m.role === 'assistant').length} replies`],
    ['Page', String(meta.page || '/').slice(0, 200)],
    ['Referrer', String(meta.referrer || '(direct)').slice(0, 300)],
    ['UTM', utm || '(none)'],
    ['Location', where],
    ['Device', String(meta.device || 'unknown').slice(0, 20)],
    ['Tools used', [...new Set(msgs.filter((m) => m.role === 'system' && m.content.startsWith('(tools: ')).flatMap((m) => m.content.slice(8, -1).split(', ')))].join(', ') || '(none)'],
    ['Booking card shown', msgs.some((m) => m.role === 'system' && m.content.startsWith('(booking card shown')) ? 'yes' : 'no'],
    ['Booking clicked', msgs.some((m) => m.role === 'system' && m.content.startsWith('(visitor clicked Book')) ? 'YES' : 'no'],
    ['Booked on Calendly', msgs.some((m) => m.role === 'system' && m.content.startsWith('(visitor BOOKED')) ? 'YES' : 'not seen'],
    ['Session', sid],
  ];
  const label = { user: 'Visitor', assistant: 'AI', system: 'Note' };
  const text = 'Chat transcript from nahfid.vercel.app\n\n' + info.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n\n' +
    msgs.map((m) => `[${ist(m.t)}] ${label[m.role]}: ${m.content}`).join('\n\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111"><h2 style="margin:0 0 12px">Chat transcript from nahfid.vercel.app</h2><table style="border-collapse:collapse;margin-bottom:16px">${info.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;color:#666">${k}</td><td style="padding:3px 0">${esc(v)}</td></tr>`).join('')}</table>` +
    msgs.map((m) => `<div style="margin:0 0 10px;padding:10px 14px;border-radius:10px;white-space:pre-wrap;background:${m.role === 'user' ? '#fff7d6' : m.role === 'assistant' ? '#f4f4f5' : '#fde8e8'}"><div style="font-size:11px;color:#777;margin-bottom:4px">${label[m.role]} &middot; ${esc(ist(m.t))}</div>${esc(m.content)}</div>`).join('') + '</div>';
  const first = (msgs.find((m) => m.role === 'user') || {}).content || '';
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'nahfid-portfolio-chat' },
      body: JSON.stringify({ from: 'Portfolio chat <chat@updates.blogllm.com>', to: [to], subject: `${(info.find((r) => r[0] === 'Booked on Calendly') || [])[1] === 'YES' ? 'BOOKED - ' : (info.find((r) => r[0] === 'Booking clicked') || [])[1] === 'YES' ? 'Clicked Book - ' : ''}Chat transcript (${userCount} msg): "${first.slice(0, 50)}${first.length > 50 ? '...' : ''}"`, text, html }),
    });
    if (!r.ok) SENT.delete(dedupe);
  } catch { SENT.delete(dedupe); }
  return res.status(204).end();
}
