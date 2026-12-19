import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, ORIGIN, config } from './config.js';

const TOKEN_FILE = path.join(ROOT, 'google-token.json');
const REDIRECT = `${ORIGIN}/auth/callback`;

// Read only, on purpose. Google itself refuses sending, deleting and creating with these.
export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
];

let pendingState = null;
let access = null; // { token, expires }

export const isConnected = () => fs.existsSync(TOKEN_FILE);

export function authUrl() {
  const { clientId, clientSecret } = config();
  if (!clientId || !clientSecret) throw new Error('Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env first.');
  pendingState = crypto.randomBytes(24).toString('hex');
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state: pendingState,
  });
}

async function tokenRequest(params) {
  const { clientId, clientSecret } = config();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(body.error_description || body.error || `Google sign-in failed (${res.status})`);
    err.code = body.error;
    throw err;
  }
  return body;
}

export async function finishAuth(code, state) {
  if (!pendingState || state !== pendingState) throw new Error('Sign-in expired. Click Connect Google again.');
  pendingState = null;
  const t = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: REDIRECT });
  if (!t.refresh_token) throw new Error('Google sent no refresh token. Click Connect Google again.');
  const granted = (t.scope || '').split(' ');
  if (!SCOPES.every((s) => granted.includes(s))) {
    throw new Error('Both permissions are needed. Connect again and tick Calendar and Gmail.');
  }
  fs.writeFileSync(TOKEN_FILE, JSON.stringify({ refresh_token: t.refresh_token }), { mode: 0o600 });
  access = { token: t.access_token, expires: Date.now() + t.expires_in * 1000 };
}

async function accessToken() {
  if (!isConnected()) throw new Error('Google is not connected. Click Connect Google on the dashboard.');
  if (access && access.expires > Date.now() + 60000) return access.token;
  const { refresh_token } = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
  try {
    const t = await tokenRequest({ refresh_token, grant_type: 'refresh_token' });
    access = { token: t.access_token, expires: Date.now() + t.expires_in * 1000 };
    return access.token;
  } catch (err) {
    if (err.code === 'invalid_grant') {
      fs.rmSync(TOKEN_FILE, { force: true });
      access = null;
      throw new Error('Google sign-in ran out. Click Connect Google again.');
    }
    throw err;
  }
}

async function api(url, params) {
  const token = await accessToken();
  const query = params ? `?${new URLSearchParams(params)}` : '';
  const res = await fetch(url + query, {
    headers: { authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `Google error ${res.status}`);
  return body;
}

// Local-midnight bounds for an inclusive YYYY-MM-DD range.
export function dayRange(startDate, endDate = startDate) {
  const parse = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
    if (!m) throw new Error('Dates must look like YYYY-MM-DD.');
    return [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  };
  const [y1, m1, d1] = parse(startDate);
  const [y2, m2, d2] = parse(endDate);
  const start = new Date(y1, m1, d1);
  const end = new Date(y2, m2, d2 + 1);
  if (end <= start) throw new Error('The end date is before the start date.');
  return { start, end };
}

export async function getEvents(startDate, endDate) {
  const { start, end } = dayRange(startDate, endDate);
  const base = 'https://www.googleapis.com/calendar/v3';
  const { items: calendars = [] } = await api(`${base}/users/me/calendarList`);
  const shown = calendars.filter((c) => c.selected || c.primary);
  const lists = await Promise.all(shown.map(async (c) => {
    const { items = [] } = await api(`${base}/calendars/${encodeURIComponent(c.id)}/events`, {
      timeMin: start.toISOString(),
      timeMax: end.toISOString(),
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '50',
    });
    return items.filter((e) => e.status !== 'cancelled').map((e) => ({
      title: e.summary || '(no title)',
      start: e.start.dateTime || e.start.date,
      end: e.end.dateTime || e.end.date,
      all_day: !e.start.dateTime,
      location: e.location || undefined,
      calendar: c.primary ? undefined : c.summary,
    }));
  }));
  return lists.flat().sort((a, b) => new Date(a.start) - new Date(b.start));
}

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

export async function getUnreadCount() {
  return (await api(`${GMAIL}/labels/INBOX`)).messagesUnread ?? 0;
}

export async function searchMail(query) {
  const { messages = [] } = await api(`${GMAIL}/messages`, { q: query, maxResults: '5' });
  return Promise.all(messages.map(async ({ id }) => {
    const params = new URLSearchParams({ format: 'metadata' });
    for (const h of ['From', 'Subject', 'Date']) params.append('metadataHeaders', h);
    const m = await api(`${GMAIL}/messages/${id}`, params);
    const header = (n) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value || '';
    return {
      from: header('from').replace(/\s+<[^>]*>/, '').replace(/"/g, ''),
      subject: header('subject'),
      date: header('date'),
      unread: (m.labelIds || []).includes('UNREAD'),
      preview: m.snippet,
    };
  }));
}
