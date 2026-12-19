import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PORT = 5180;
export const ORIGIN = `http://localhost:${PORT}`;

// Read on every call, so pasting a key into .env works without a restart.
export function config() {
  let file = {};
  try {
    file = parseEnv(fs.readFileSync(path.join(ROOT, '.env'), 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const get = (name, fallback = '') => (file[name] || process.env[name] || fallback).trim();
  return {
    geminiKey: get('GEMINI_API_KEY'),
    clientId: get('GOOGLE_CLIENT_ID'),
    clientSecret: get('GOOGLE_CLIENT_SECRET'),
    youtubeKey: get('YOUTUBE_API_KEY'),
    voice: get('VOICE_NAME', 'Charon'),
    language: get('VOICE_LANGUAGE', 'ml'),
    model: get('GEMINI_MODEL', 'gemini-live-1'),
    geminiBaseUrl: get('GEMINI_BASE_URL'), // only used for testing against a fake Gemini
  };
}
