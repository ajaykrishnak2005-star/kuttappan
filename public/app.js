const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const STATUS = {
  idle: 'Press the mic and talk.',
  connecting: 'Waking him up.',
  listening: 'Listening.',
  thinking: 'Thinking.',
  talking: 'Talking. Speak up to interrupt him.',
};
function setMood(mood) {
  document.body.dataset.mood = mood === 'connecting' ? 'idle' : mood;
  if ($('status').textContent !== STATUS[mood]) $('status').textContent = STATUS[mood];
}
function notice(text) {
  $('notice').textContent = text || '';
  $('notice').hidden = !text;
}

/* ---------- dashboard ---------- */

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const asDate = (ymd) => new Date(`${ymd}T00:00`);

function projectRow(p, today) {
  const li = el('li');
  const done = String(p.status).toLowerCase() === 'done';
  const name = el('p', 'name');
  name.append(el('span', done ? 'done' : '', p.name));
  if (done) {
    name.append(el('span', 'due done', 'Done'));
  } else if (p.due) {
    const day = asDate(p.due);
    const label = Number.isNaN(day.getTime()) ? p.due : day.toLocaleDateString([], { day: 'numeric', month: 'short' });
    const late = p.due < today;
    name.append(el('span', late ? 'due late' : 'due', late ? `Was due ${label}` : `Due ${label}`));
  }
  const bar = el('progress');
  bar.max = 100;
  bar.value = Number(p.progress) || 0;
  bar.setAttribute('aria-label', `${p.name} progress`);
  li.append(name, bar);
  if (p.next && !done) li.append(el('p', '', `Next: ${p.next}`));
  return li;
}

function render(s) {
  $('date').textContent = asDate(s.today).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

  $('setup').hidden = !s.missing.length;
  $('missing').replaceChildren(...s.missing.map((k) => el('li', '', k)));

  const works = s.works.value;
  $('focus').textContent = works?.today.focus || '';
  $('projects').replaceChildren(...(works
    ? works.projects.map((p) => projectRow(p, s.today))
    : [el('li', '', s.works.error)]));
  if (works && !works.projects.length) $('projects').append(el('li', '', 'No projects yet. Add them to works.json.'));

  $('connect').hidden = s.google || s.missing.some((k) => k.startsWith('GOOGLE_'));
  const events = s.meetings.value;
  let rows = [];
  if (events?.length) {
    rows = events.map((e) => {
      const li = el('li');
      li.append(el('time', '', e.all_day ? 'All day' : time(e.start)), el('span', '', e.title));
      return li;
    });
  } else {
    rows = [el('li', 'plain', s.meetings.error || (s.google ? 'No meetings today.' : 'Connect Google to see meetings and mail.'))];
  }
  $('meetings').replaceChildren(...rows);
  const n = s.unread.value;
  $('mail').textContent = n === undefined ? '' : n === 0 ? 'No unread mail.' : `${n} unread ${n === 1 ? 'mail' : 'mails'} in your inbox.`;
}

async function refresh() {
  try {
    const res = await fetch('/api/state');
    if (!res.ok) throw new Error(await res.text());
    render(await res.json());
  } catch {
    notice('The Kuttappan server is not answering. Run start.bat again.');
  }
}

/* ---------- YouTube ---------- */

function playVideo({ id, title }) {
  const frame = document.createElement('iframe');
  frame.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1`;
  frame.allow = 'autoplay; encrypted-media; fullscreen';
  frame.title = title;
  $('screen').replaceChildren(frame);
  $('video-title').textContent = title;
  $('video').hidden = false;
  $('video').scrollIntoView({ block: 'nearest' });
}
function stopVideo() {
  $('screen').replaceChildren();
  $('video').hidden = true;
}
$('stop-video').onclick = stopVideo;

/* ---------- voice ---------- */

let call = null; // everything belonging to the open conversation

async function start() {
  const c = call = { sources: new Set(), playAt: 0, newTurn: true, spokeAt: 0, waiting: false, working: false };
  notice('');
  setMood('connecting');
  $('mic').disabled = true;
  try {
    c.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    c.input = new AudioContext({ sampleRate: 16000 });
    c.output = new AudioContext({ sampleRate: 24000 });
    c.meter = c.output.createAnalyser();
    c.meter.fftSize = 512;
    c.meter.connect(c.output.destination);
    await c.input.audioWorklet.addModule('/mic-worklet.js');
  } catch (err) {
    hangUp(c, err.name === 'NotAllowedError'
      ? 'The browser blocked the microphone. Allow it from the icon next to the address, then press the mic again.'
      : err.name === 'NotFoundError' ? 'No microphone found. Plug one in, then press the mic again.'
        : `The microphone did not start: ${err.message}`);
    return;
  }

  c.ws = new WebSocket(`ws://${location.host}/live`);
  c.ws.binaryType = 'arraybuffer';
  c.ws.onmessage = ({ data }) => {
    if (call !== c) return;
    if (typeof data === 'string') onEvent(c, JSON.parse(data));
    else playAudio(c, data);
  };
  c.ws.onclose = () => hangUp(c, c.error || 'The conversation ended. Press the mic to start again.');
}

function onReady(c) {
  const mic = new AudioWorkletNode(c.input, 'mic', { numberOfOutputs: 0 });
  mic.port.onmessage = ({ data }) => {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    c.ws.send(data);
    let sum = 0;
    for (const s of data) sum += s * s;
    c.level = Math.sqrt(sum / data.length) / 32768;
    if (c.level > 0.02) c.spokeAt = performance.now();
  };
  c.input.createMediaStreamSource(c.stream).connect(mic);
  $('mic').disabled = false;
  $('mic').setAttribute('aria-pressed', 'true');
  $('mic-label').textContent = 'Stop listening';
  tick(c);
}

function onEvent(c, e) {
  if (e.type === 'ready') onReady(c);
  else if (e.type === 'error') c.error = e.message;
  else if (e.type === 'interrupted') silence(c);
  else if (e.type === 'tool') c.working = true;
  else if (e.type === 'play') playVideo(e);
  else if (e.type === 'stop') stopVideo();
  else if (e.type === 'refresh') refresh();
  else if (e.type === 'turn') {
    c.newTurn = true;
    c.waiting = c.working = false;
  } else if (e.type === 'heard' || e.type === 'said') {
    if (c.newTurn) {
      $('heard').textContent = $('said').textContent = '';
      c.newTurn = false;
    }
    if (e.type === 'heard') c.waiting = true;
    $(e.type).textContent += e.text;
    $('speech').hidden = false;
    $('speech').scrollTop = $('speech').scrollHeight;
  }
}

function playAudio(c, data) {
  const pcm = new Int16Array(data);
  if (!pcm.length) return;
  const buffer = c.output.createBuffer(1, pcm.length, 24000);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
  const source = c.output.createBufferSource();
  source.buffer = buffer;
  source.connect(c.meter);
  c.playAt = Math.max(c.playAt, c.output.currentTime + 0.05);
  source.start(c.playAt);
  c.playAt += buffer.duration;
  c.sources.add(source);
  source.onended = () => c.sources.delete(source);
  c.waiting = c.working = false;
}

function silence(c) {
  for (const s of c.sources) s.stop();
  c.sources.clear();
  c.playAt = 0;
}

// Every frame: pick the mood, and drive his mouth or the mic ring from the real sound level.
function tick(c) {
  if (call !== c) return;
  const talking = c.sources.size > 0;
  let loud = 0;
  if (talking) {
    const wave = new Float32Array(c.meter.fftSize);
    c.meter.getFloatTimeDomainData(wave);
    loud = Math.min(1, Math.sqrt(wave.reduce((a, v) => a + v * v, 0) / wave.length) * 5);
    setMood('talking');
  } else {
    const quietFor = performance.now() - c.spokeAt;
    const thinking = c.working || (c.waiting && quietFor > 700 && quietFor < 8000);
    if (!thinking) loud = Math.min(1, (c.level || 0) * 6);
    setMood(thinking ? 'thinking' : 'listening');
  }
  document.documentElement.style.setProperty('--loud', loud.toFixed(2));
  requestAnimationFrame(() => tick(c));
}

function hangUp(c, message) {
  if (call !== c) return;
  call = null;
  silence(c);
  c.stream?.getTracks().forEach((t) => t.stop());
  c.input?.close();
  c.output?.close();
  c.ws?.close();
  document.documentElement.style.setProperty('--loud', 0);
  $('mic').disabled = false;
  $('mic').setAttribute('aria-pressed', 'false');
  $('mic-label').textContent = 'Talk to Kuttappan';
  setMood('idle');
  notice(message);
}

$('mic').onclick = () => (call ? hangUp(call) : start());

const params = new URLSearchParams(location.search);
if (params.has('notice')) {
  notice(params.get('notice'));
  history.replaceState(null, '', '/');
}
setMood('idle');
refresh();
setInterval(refresh, 60000);
