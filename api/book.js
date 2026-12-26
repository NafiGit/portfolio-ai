import {createHash} from 'node:crypto';

const duration = 15 * 60_000;
const hour = 60 * 60_000;

function parseRequest(req) {
  const headers = req.headers || {};
  if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type']) ||
      headers['sec-fetch-site'] === 'cross-site') return null;
  try {
    if (headers.origin && new URL(headers.origin).host !== headers.host) return null;
    const raw = req.body;
    const json = Buffer.isBuffer(raw) ? raw.toString('utf8') : typeof raw === 'string' ? raw : JSON.stringify(raw);
    if (Buffer.byteLength(json) > 8192) return null;
    const body = JSON.parse(json);
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        (body.website !== undefined && body.website !== '')) return null;
    return body;
  } catch {
    return null;
  }
}

function validate(body, now) {
  if (!body) return {error: 'invalid_request'};
  const {start, timeZone} = body;
  if (typeof start !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::00(?:\.0{1,3})?)?Z$/.test(start)) {
    return {error: 'invalid_start'};
  }
  const iso = start.slice(0, 16) + ':00.000Z';
  const time = Date.parse(iso);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== iso || new Date(time + duration).getUTCFullYear() > 9999) {
    return {error: 'invalid_start'};
  }
  if (time <= now) return {error: 'past_start'};
  if (typeof timeZone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+./-]{0,63}$/.test(timeZone)) {
    return {error: 'invalid_time_zone'};
  }
  try {
    new Intl.DateTimeFormat('en', {timeZone});
  } catch {
    return {error: 'invalid_time_zone'};
  }

  if (typeof body.email !== 'string' || /[\r\n]/.test(body.email)) return {error: 'invalid_email'};
  const email = body.email.trim();
  if (email.length > 254 || !/^[a-zA-Z0-9.!#$%&'*+/=?^_{}|~-]{1,64}@[a-zA-Z0-9.-]+$/.test(email) ||
      email.startsWith('.') || email.includes('..') || email.includes('.@')) return {error: 'invalid_email'};
  const labels = email.split('@')[1].split('.');
  if (labels.length < 2 || labels.some(label => !label || label.length > 63 || label.startsWith('-') || label.endsWith('-'))) {
    return {error: 'invalid_email'};
  }
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (!reason || reason.length > 300 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason)) return {error: 'invalid_reason'};
  return {time, timeZone, email, reason: reason.replace(/\s+/g, ' ')};
}

function format(instant, timeZone) {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'shortOffset',
  }).format(instant);
}

// iCalendar limits each physical line to 75 octets, including the continuation space.
function fold(line) {
  const parts = [];
  let part = '';
  for (const char of line) {
    if (Buffer.byteLength(part + char) > 75) {
      parts.push(part);
      part = ' ';
    }
    part += char;
  }
  return [...parts, part].join('\r\n');
}

function calendar({time, email, reason}, id) {
  const utc = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace('.000Z', 'Z');
  const escape = value => value.replace(/[\\,;]/g, '\\$&');
  // A tentative event for manual import only. Keep the revision stable across Resend retries.
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nahfid Nissar//Portfolio//EN',
    'BEGIN:VEVENT', 'UID:' + id + '@nahfid.vercel.app',
    'DTSTAMP:' + utc(time), 'DTSTART:' + utc(time), 'DTEND:' + utc(time + duration),
    'STATUS:TENTATIVE', 'SUMMARY:Call request from ' + escape(email),
    'DESCRIPTION:' + escape(reason), 'END:VEVENT', 'END:VCALENDAR', '',
  ];
  return {filename: 'call-request.ics', content: Buffer.from(lines.map(fold).join('\r\n')).toString('base64')};
}

async function notify(booking, id, env, send) {
  const {time, timeZone, email, reason} = booking;
  const local = format(time, 'Asia/Kolkata');
  const text = [
    email + ' requested a 15-minute call.', '', reason, '',
    'India (IST)', local + ' to ' + format(time + duration, 'Asia/Kolkata'), '',
    'Visitor (' + timeZone + ')', format(time, timeZone) + ' to ' + format(time + duration, timeZone), '',
    'Reply to confirm a time and share a meeting link. Only you received this request.',
  ].join('\n');
  try {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6000),
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json',
        'User-Agent': 'nahfid-portfolio-booking', 'Idempotency-Key': 'booking-' + id,
      },
      body: JSON.stringify({
        from: 'Portfolio bookings <chat@updates.blogllm.com>', to: [env.CHAT_NOTIFY_TO],
        reply_to: email, subject: '15-minute call request for ' + local + ' (IST)',
        text, attachments: [calendar(booking, id)],
      }),
    });
    if (response.status === 429) return 429;
    if (!response.ok) return 502;
    const result = await response.json();
    return typeof result?.id === 'string' && result.id.trim() && !result.error ? 200 : 502;
  } catch {
    return 502;
  }
}

export function createBookingHandler({env = process.env, send = fetch, now = Date.now} = {}) {
  // Best-effort limits per warm instance. Resend also deduplicates retries across instances.
  const attempts = [];
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const fail = (status, error) => res.status(status).json({error});
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return fail(405, 'method_not_allowed');
    }
    const stamp = now();
    const booking = validate(parseRequest(req), stamp);
    if (booking.error) return fail(400, booking.error);
    if (!env.RESEND_API_KEY?.trim() || !env.CHAT_NOTIFY_TO?.trim()) return fail(503, 'booking_unavailable');

    const id = createHash('sha256').update(JSON.stringify(booking)).digest('hex');
    while (attempts.length && stamp - attempts[0].stamp >= hour) attempts.shift();
    let attempt = attempts.find(item => item.id === id);
    if (!attempt) {
      const h = req.headers;
      const ip = String(h['x-vercel-forwarded-for'] || h['x-forwarded-for'] || h['x-real-ip'] || '').split(',')[0].trim();
      if (attempts.length >= 30 || attempts.filter(item => item.ip === ip).length >= 5) return fail(429, 'rate_limited');
      attempt = {stamp, ip, id, result: notify(booking, id, env, send)};
      attempts.push(attempt);
    }
    const status = await attempt.result;
    if (status === 200) return res.status(200).json({ok: true});
    // Charge failed attempts to the limit, but let a visitor retry a transient failure.
    attempt.id = null;
    return status === 429 ? fail(429, 'rate_limited') : fail(502, 'notification_failed');
  };
}

export default createBookingHandler();
