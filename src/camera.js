// Live camera scanning: preview, auto-capture, overlay. Works with any camera
// the browser exposes: built-in webcams, Continuity Camera (iPhone as a Mac
// webcam, incl. Desk View), iPad rear cameras, document cameras.
//
// Cycle: search -> steady (corners found and still) -> collect (~2 s, keep
// the frame with the fewest unclear marks, which helps against glare) ->
// capture -> wait (until the sheet leaves, or a different sheet appears).

const MAX_SIDE = 2048;          // frames are downscaled to this for scanning
// Heat/battery: 1080p is plenty (a card filling the frame gets 8+ px/mm),
// and scanning is paced rather than run flat out.
// resizeMode none: take a native camera mode rather than letting the browser
// crop/scale to the ideal (Chrome crops otherwise, which can cut off a card).
const IDEAL = { width: { ideal: 1920 }, height: { ideal: 1080 }, resizeMode: { ideal: 'none' } };
const SEARCH_MS = 200;          // min time between scans while looking/steadying
const WAIT_MS = 500;            // ...while waiting for the sheet to be swapped
const STEADY_FRAMES = 2;        // consecutive detections that must agree
const STEADY_MOVE = 0.02;       // max corner movement between them (x frame diagonal)
const COLLECT_MS = 2000;        // look for a cleaner frame for up to this long
const GONE_FRAMES = 2;          // misses before the sheet counts as removed
const NEW_SHEET_DIFF = 0.15;    // answer difference that means a new sheet
const PREF = /iphone|continuity|desk view|back|rear|environment|document|doc cam|ipevo|elmo|hovercam|okiocam/i;
const DEVICE_KEY = 'omr-tool:camera';

export async function listCameras() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput');
}

export function preferredCamera(cams) {
  let saved = null;
  try { saved = localStorage.getItem(DEVICE_KEY); } catch { /* ignore */ }
  return cams.find((c) => c.deviceId === saved) ?? cams.find((c) => PREF.test(c.label)) ?? cams[0] ?? null;
}

export function cameraError(err) {
  switch (err?.name) {
    case 'NotAllowedError': return 'Camera blocked. Allow it in the site settings.';
    case 'NotFoundError': case 'OverconstrainedError': return 'No camera found.';
    case 'NotReadableError': return 'Camera in use by another app.';
    case 'SecurityError': return 'Camera needs https or 127.0.0.1.';
    default: return `Couldn’t start the camera (${err?.message ?? err}).`;
  }
}

const flagsOf = (res) =>
  res.questions.filter((q) => q.status === 'ambiguous' || q.status === 'multiple').length +
  (res.version && res.version.status === 'ambiguous' ? 1 : 0);

export class LiveScanner {
  // opts: { video, overlay (canvas), onStatus(text, tone), onCapture(px, res), auto (bool) }
  constructor(opts) {
    Object.assign(this, opts);
    this.auto ??= true;
    this.worker = new Worker(new URL('./scan/worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => this.onResult(e.data);
    this.busy = false;
    this.seq = 0;
    this.pending = new Map(); // id -> frame pixels
    this.reset('search');
  }

  reset(state) {
    this.state = state;
    this.history = [];
    this.misses = 0;
    this.collect = null;
  }

  async start(deviceId) {
    this.stop(false);
    const video = deviceId ? { deviceId: { exact: deviceId }, ...IDEAL } : { facingMode: { ideal: 'environment' }, ...IDEAL };
    this.stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
    const track = this.stream.getVideoTracks()[0];
    this.deviceId = track.getSettings().deviceId ?? deviceId ?? null;
    try { if (this.deviceId) localStorage.setItem(DEVICE_KEY, this.deviceId); } catch { /* ignore */ }
    // A fresh <video> per stream: iOS Safari keeps rendering a reused element
    // at the previous camera's frame shape (squished or shrunken preview).
    if (this.video.srcObject) {
      const fresh = this.video.cloneNode(false);
      this.video.replaceWith(fresh);
      this.video = fresh;
    }
    this.video.addEventListener('resize', () => this.fit()); // frame size changed
    this.video.srcObject = this.stream;
    await this.video.play();
    this.fit();
    this.onResize ??= () => this.fit();
    window.addEventListener('resize', this.onResize);
    this.running = true;
    this.reset('search');
    this.status('Looking for a sheet…');
    this.tick();
    const s = track.getSettings();
    return { label: track.label, width: s.width, height: s.height };
  }

  // Sizes the video box to the camera's aspect ratio inside the available
  // area, so the overlay (same box) lines up exactly. iOS Safari doesn't
  // reliably letterbox <video> with object-fit, so no letterboxing at all.
  fit() {
    const frame = this.video.parentElement;
    const view = frame?.parentElement;
    const { videoWidth: vw, videoHeight: vh } = this.video;
    if (!view || !vw || !vh) return;
    const aw = view.clientWidth;
    const ah = view.clientHeight;
    const w = Math.min(aw, ah * (vw / vh));
    frame.style.width = `${Math.floor(w)}px`;
    frame.style.height = `${Math.floor(w * (vh / vw))}px`;
  }

  stop(terminate = true) {
    if (this.onResize) window.removeEventListener('resize', this.onResize);
    this.running = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.busy = false; // a result for the old stream may never arrive
    if (terminate) this.worker.terminate();
    this.clearOverlay();
  }

  status(text, tone = '') {
    this.onStatus?.(text, tone);
  }

  // Grab the next frame whenever the worker is free.
  tick() {
    if (!this.running) return;
    const next = () => (this.video.requestVideoFrameCallback ? this.video.requestVideoFrameCallback(() => this.tick()) : setTimeout(() => this.tick(), 60));
    const gap = this.state === 'wait' ? WAIT_MS : this.state === 'collect' ? 0 : SEARCH_MS;
    if (this.busy || document.hidden || !this.video.videoWidth || performance.now() - (this.lastScan ?? 0) < gap) {
      next();
      return;
    }
    this.lastScan = performance.now();
    const px = this.grab();
    const id = ++this.seq;
    this.pending.set(id, px);
    this.busy = true;
    this.worker.postMessage({ id, width: px.width, height: px.height, buffer: px.data.buffer.slice(0) });
    next();
  }

  grab() {
    const { videoWidth: w, videoHeight: h } = this.video;
    const s = Math.min(1, MAX_SIDE / Math.max(w, h));
    const cw = Math.round(w * s);
    const ch = Math.round(h * s);
    this.canvas ??= new OffscreenCanvas(cw, ch);
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, cw, ch);
    return ctx.getImageData(0, 0, cw, ch);
  }

  onResult({ id, res, error }) {
    this.busy = false;
    const px = this.pending.get(id);
    this.pending.delete(id);
    if (!this.running) return;
    if (error || !res) {
      this.status(`Scanner error: ${error}`, 'warn');
      return;
    }
    this.last = { px, res };
    this.drawOverlay(px, res);
    if (!res.ok) return this.onMiss(res);
    this.onHit(px, res);
  }

  onMiss(res) {
    this.history = [];
    if (this.state === 'collect') return; // keep the frames we have
    if (this.state === 'wait') {
      if (++this.misses >= GONE_FRAMES) {
        this.reset('search');
        this.status('Ready.');
      }
      return;
    }
    this.status(res.reason === 'sheet-not-identified'
      ? 'Can’t read the ID strip. Move closer.'
      : 'Looking for a sheet…');
  }

  onHit(px, res) {
    this.misses = 0;
    const frame = { px, res, t: performance.now() };
    if (this.state === 'collect') {
      this.collect.frames.push(frame);
      if (flagsOf(res) === 0 || performance.now() - this.collect.start > COLLECT_MS) this.finishCollect();
      return;
    }
    this.history.push(frame);
    if (this.history.length > STEADY_FRAMES) this.history.shift();
    const steady = this.history.length === STEADY_FRAMES && this.history.every((f, i) => i === 0 || moved(this.history[i - 1], f) < STEADY_MOVE);
    if (this.state === 'wait') {
      // Same sheet still there? A clearly different set of answers means the
      // teacher swapped sheets without lifting the camera.
      if (steady && differs(this.captured, res) >= NEW_SHEET_DIFF) this.startCollect();
      else this.status('Saved. Next sheet.', 'ok');
      return;
    }
    if (!steady) {
      this.status('Hold still…');
      return;
    }
    if (this.auto) this.startCollect();
    else this.status('Sheet found. Press Capture.', 'ok');
  }

  startCollect() {
    this.state = 'collect';
    this.collect = { start: performance.now(), frames: [...this.history] };
    if (this.collect.frames.some((f) => flagsOf(f.res) === 0)) this.finishCollect();
    else this.status('Reading…');
  }

  finishCollect() {
    const frames = this.collect.frames;
    // Fewest unclear marks, then best registration.
    frames.sort((a, b) => flagsOf(a.res) - flagsOf(b.res) || b.res.fit - a.res.fit);
    this.capture(frames[0]);
  }

  // Manual capture: the best frame collected so far, else the latest hit.
  captureNow() {
    if (this.state === 'collect' && this.collect.frames.length) return this.finishCollect();
    if (this.last?.res?.ok) return this.capture(this.last);
    this.status('No sheet in view.', 'warn');
  }

  capture(frame) {
    this.captured = frame.res;
    this.state = 'wait';
    this.collect = null;
    this.history = [];
    this.onCapture?.(frame.px, frame.res); // the page plays the sound once it knows the outcome
  }

  // ── Overlay ────────────────────────────────────────────────────────────

  drawOverlay(px, res) {
    this.fit();
    const cv = this.overlay;
    const rect = this.video.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(rect.width * dpr);
    cv.height = Math.round(rect.height * dpr);
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, cv.width, cv.height);
    if (!res.ok || !res.corners) return;
    // The box has the frame's aspect ratio (see fit), so one scale fits all.
    const sx = cv.width / px.width;
    const sy = cv.height / px.height;
    const pts = ['tl', 'tr', 'br', 'bl'].map((k) => res.corners[k]).map(([x, y]) => [x * sx, y * sy]);
    ctx.lineWidth = 4 * dpr;
    ctx.strokeStyle = this.state === 'wait' ? '#22c55e' : '#facc15';
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  }

  clearOverlay() {
    const cv = this.overlay;
    cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
  }
}

function moved(a, b) {
  const diag = Math.hypot(b.px.width, b.px.height);
  return Math.max(...['tl', 'tr', 'br', 'bl'].map((k) => Math.hypot(a.res.corners[k][0] - b.res.corners[k][0], a.res.corners[k][1] - b.res.corners[k][1]))) / diag;
}

function differs(a, b) {
  if (!a) return 1;
  const n = Math.min(a.questions.length, b.questions.length);
  let d = 0;
  for (let i = 0; i < n; i++) if (a.questions[i].marks.join('') !== b.questions[i].marks.join('')) d++;
  return n ? d / n : 1;
}

// ── Sounds ───────────────────────────────────────────────────────────────
// Browsers only allow audio started from a user action, so call
// unlockSounds() from a click (e.g. opening the camera).

let audio = null;
export let soundOn = true;
export function setSound(on) { soundOn = on; }

export function unlockSounds() {
  try {
    // iOS: play through the silent switch, like media rather than ringer.
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state !== 'running') audio.resume();
    // iOS only unlocks audio once something actually plays during the tap.
    const src = audio.createBufferSource();
    src.buffer = audio.createBuffer(1, 1, 22050);
    src.connect(audio.destination);
    src.start(0);
  } catch { /* no audio: fine */ }
}

const TONES = {
  ok: [[880, 0, 0.07], [1320, 0.09, 0.09]],     // rising double blip: saved, move on
  check: [[520, 0, 0.22]],                        // single lower tone: saved, needs a look
  error: [[200, 0, 0.12], [200, 0.16, 0.12]],     // low double buzz: not saved
};

export function playSound(kind) {
  if (!soundOn || !audio) return;
  // Starting the camera can suspend/interrupt audio on iOS; wake it first.
  if (audio.state !== 'running') audio.resume().then(() => tones(kind), () => {});
  else tones(kind);
}

function tones(kind) {
  try {
    const t0 = audio.currentTime + 0.01;
    for (const [freq, at, len] of TONES[kind] ?? TONES.ok) {
      const o = audio.createOscillator();
      const g = audio.createGain();
      o.type = kind === 'error' ? 'square' : 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0 + at);
      g.gain.exponentialRampToValueAtTime(kind === 'error' ? 0.08 : 0.25, t0 + at + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      o.connect(g).connect(audio.destination);
      o.start(t0 + at);
      o.stop(t0 + at + len + 0.02);
    }
  } catch { /* ignore */ }
}
