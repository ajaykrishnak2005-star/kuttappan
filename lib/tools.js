import { Behavior } from '@google/genai';
import { config } from './config.js';
import { getEvents, getUnreadCount, searchMail } from './google.js';
import { markDone, readWorks } from './works.js';

const str = (description) => ({ type: 'string', description });
const tool = (name, description, properties = {}, required = []) => ({
  name,
  description,
  behavior: Behavior.BLOCKING, // he waits for the real answer instead of guessing
  parametersJsonSchema: { type: 'object', properties, required },
});

export const declarations = [
  tool('get_projects', "Latest projects, deadlines, progress, today's focus and what is due today."),
  tool('get_calendar', 'Read calendar events between two dates, inclusive. Read only.', {
    start_date: str('YYYY-MM-DD'),
    end_date: str('YYYY-MM-DD, same as start_date for one day'),
  }, ['start_date', 'end_date']),
  tool('get_unread_count', 'How many unread mails are in the inbox.'),
  tool('search_mail', 'Find mails. Read only. Returns up to five matches, newest first.', {
    query: str('Gmail search, for example: from:ravi invoice newer_than:7d'),
  }, ['query']),
  tool('mark_done', 'Mark one project or task done. Only when the user clearly asks.', {
    item: str('Exact name of the project, next task, due item or focus from get_projects'),
  }, ['item']),
  tool('play_youtube', 'Find a YouTube video and play it on the dashboard.', {
    query: str('What to search for'),
  }, ['query']),
  tool('stop_youtube', 'Stop the video that is playing.'),
];

// YouTube sends titles HTML-escaped.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ENTITIES[e]);

async function findVideo(query) {
  const { youtubeKey } = config();
  if (!youtubeKey) throw new Error('YOUTUBE_API_KEY is missing from .env.');
  const res = await fetch('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams({
    part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '1', q: query, key: youtubeKey,
  }), { signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error?.message || `YouTube error ${res.status}`);
  const hit = body.items?.[0];
  return hit && { id: hit.id.videoId, title: decode(hit.snippet.title) };
}

// notify(event) pushes a message to the dashboard.
export async function runTool(name, args = {}, notify = () => {}) {
  switch (name) {
    case 'get_projects':
      return readWorks();
    case 'get_calendar':
      return { events: await getEvents(args.start_date, args.end_date) };
    case 'get_unread_count':
      return { unread: await getUnreadCount() };
    case 'search_mail':
      return { mails: await searchMail(args.query) };
    case 'mark_done': {
      const result = markDone(args.item);
      if (result.ok) notify({ type: 'refresh' });
      return result;
    }
    case 'play_youtube': {
      const video = await findVideo(args.query);
      if (!video) return { ok: false, error: 'No video found.' };
      notify({ type: 'play', ...video });
      return { ok: true, playing: video.title };
    }
    case 'stop_youtube':
      notify({ type: 'stop' });
      return { ok: true };
    default:
      return { ok: false, error: `Unknown tool ${name}` };
  }
}
