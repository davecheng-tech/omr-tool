// A one-shot camera dialog: resolves with the first captured scan result,
// or null if cancelled. Builds its own DOM (same styles as the quiz page's).

import { LiveScanner, listCameras, preferredCamera, cameraError, unlockSounds } from './camera.js';

export function captureSheet({ fallback = null, prompt = '' } = {}) {
  unlockSounds(); // must run during the click that called us
  const dlg = document.createElement('dialog');
  dlg.className = 'camera-dialog';
  dlg.innerHTML = `
    <div class="camera-head">
      <label class="field inline"><span>Camera</span><select></select></label>
      <button type="button" class="cap-now">Capture now</button>
      <button type="button" class="primary cap-cancel">Cancel</button>
    </div>
    <div class="camera-view"><div class="cam-frame"><video playsinline muted autoplay></video><canvas aria-hidden="true"></canvas></div></div>
    <p class="cam-status" role="status" aria-live="polite"></p>
    <div class="cam-last"><strong></strong></div>`;
  document.body.append(dlg);
  dlg.querySelector('.cam-last strong').textContent = prompt;
  const statusEl = dlg.querySelector('.cam-status');
  const sel = dlg.querySelector('select');

  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      scanner.stop();
      dlg.close();
      dlg.remove();
      resolve(value);
    };
    const scanner = new LiveScanner({
      video: dlg.querySelector('video'),
      overlay: dlg.querySelector('canvas'),
      fallback,
      onStatus: (text, tone) => { statusEl.textContent = text; statusEl.className = `cam-status${tone ? ` ${tone}` : ''}`; },
      onCapture: (px, res) => finish({ px, res }),
    });
    dlg.querySelector('.cap-now').addEventListener('click', () => scanner.captureNow());
    dlg.querySelector('.cap-cancel').addEventListener('click', () => finish(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    const start = async (id) => {
      try {
        let info;
        try { info = await scanner.start(id); } catch (err) { if (!id) throw err; info = await scanner.start(null); }
        const cams = await listCameras();
        sel.replaceChildren(...cams.map((c, i) => new Option(c.label || `Camera ${i + 1}`, c.deviceId)));
        sel.value = scanner.deviceId ?? '';
        statusEl.textContent = `${info.label || 'Camera'} (${info.width}×${info.height}). Looking for a sheet…`;
      } catch (err) {
        statusEl.textContent = cameraError(err);
        statusEl.className = 'cam-status warn';
      }
    };
    sel.addEventListener('change', () => start(sel.value));
    dlg.showModal();
    listCameras().then((cams) => start(preferredCamera(cams)?.deviceId || null), () => start(null));
  });
}
