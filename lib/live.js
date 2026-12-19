import { GoogleGenAI, Modality } from '@google/genai';
import { config } from './config.js';
import { systemPrompt } from './persona.js';
import { declarations, runTool } from './tools.js';

const IDLE_MS = 5 * 60 * 1000;

// Joins one browser WebSocket to one Gemini Live session.
// Browser to server: binary = 16 kHz PCM. Server to browser: binary = 24 kHz PCM, text = JSON events.
export async function attach(ws) {
  let session = null;
  let handle = null; // lets a new connection continue the same conversation
  let closed = false;
  let renewing = false;
  let idle;

  const send = (event) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(event));

  const stop = (message) => {
    if (closed) return;
    closed = true;
    clearTimeout(idle);
    if (message) send({ type: 'error', message });
    session?.close();
    ws.close();
  };

  // Do not leave an open mic streaming to Google when nobody is talking.
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => stop('Nobody spoke for five minutes, so the mic was turned off.'), IDLE_MS);
  };

  async function onToolCall(calls, owner) {
    const functionResponses = await Promise.all(calls.map(async ({ id, name, args }) => {
      send({ type: 'tool', name });
      let response;
      try {
        response = await runTool(name, args, send);
      } catch (err) {
        response = { ok: false, error: err.message };
      }
      return { id, name, response };
    }));
    if (!closed && owner === session) session.sendToolResponse({ functionResponses });
  }

  async function open() {
    const { geminiKey, geminiBaseUrl, voice, language, model } = config();
    if (!geminiKey) throw new Error('Add GEMINI_API_KEY to the .env file, then press the mic again.');
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      vertexai: false,
      httpOptions: { apiVersion: 'v1beta', ...(geminiBaseUrl && { baseUrl: geminiBaseUrl }) },
    });

    let mine = null;
    let closeReason = '';
    const connecting = ai.live.connect({
      model,
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: systemPrompt(),
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
          languageCode: language,
        },
        tools: [{ functionDeclarations: declarations }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        contextWindowCompression: { slidingWindow: {} },
        sessionResumption: handle ? { handle } : {},
      },
      callbacks: {
        onmessage: (m) => onMessage(m, () => mine),
        onerror: () => {},
        onclose: (e) => {
          closeReason = e?.reason || '';
          // Only the live session matters: not one still connecting, nor one already replaced.
          if (closed || renewing || !mine || mine !== session) return;
          if (handle) renew();
          else stop(closeReason || 'Gemini closed the connection. Press the mic to start again.');
        },
      },
    });
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Gemini did not answer in 20 seconds. Check the internet connection.')), 20000);
    });
    try {
      mine = await Promise.race([connecting, timeout]);
    } catch (err) {
      connecting.then((s) => s.close(), () => {});
      throw new Error(closeReason || err.message);
    } finally {
      clearTimeout(timer);
    }
    const old = session;
    session = mine;
    old?.close();
    if (closed) mine.close();
  }

  async function renew() {
    if (renewing || closed) return;
    renewing = true;
    try {
      await open();
    } catch (err) {
      stop(`Connection lost: ${err.message}`);
    } finally {
      renewing = false;
    }
  }

  function onMessage(m, owner) {
    if (closed) return;
    const c = m.serverContent;
    if (c) {
      if (c.interrupted) send({ type: 'interrupted' });
      for (const part of c.modelTurn?.parts ?? []) {
        if (part.inlineData?.data && ws.readyState === ws.OPEN) ws.send(Buffer.from(part.inlineData.data, 'base64'));
      }
      if (c.inputTranscription?.text) {
        touch();
        send({ type: 'heard', text: c.inputTranscription.text });
      }
      if (c.outputTranscription?.text) {
        touch();
        send({ type: 'said', text: c.outputTranscription.text });
      }
      if (c.turnComplete) send({ type: 'turn' });
    }
    if (m.toolCall?.functionCalls?.length) onToolCall(m.toolCall.functionCalls, owner());
    if (m.sessionResumptionUpdate?.resumable) handle = m.sessionResumptionUpdate.newHandle || handle;
    if (m.goAway) renew();
  }

  ws.on('message', (data, isBinary) => {
    if (!isBinary || closed || !session) return;
    try {
      session.sendRealtimeInput({ audio: { data: data.toString('base64'), mimeType: 'audio/pcm;rate=16000' } });
    } catch {
      // The Gemini socket is being replaced; losing a 40 ms chunk is fine.
    }
  });
  ws.on('close', () => stop());
  ws.on('error', () => stop());

  try {
    await open();
    if (closed) return;
    touch();
    send({ type: 'ready' });
  } catch (err) {
    stop(err.message);
  }
}
