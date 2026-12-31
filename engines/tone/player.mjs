import * as Tone from 'tone';
import * as composition from 'studio-composition';
import { encodeWav } from './wav.mjs';

const status = document.querySelector('#status');
const audio = document.querySelector('audio');
const download = document.querySelector('#download');
const button = document.querySelector('#render');
const save = document.querySelector('#save-studio');
let objectUrl;
let waveBlob;

function error(reason) {
  status.textContent = reason?.message || String(reason);
  status.setAttribute('role', 'alert');
  document.body.dataset.state = 'error';
  if (window.parent !== window) window.parent.postMessage({ type: 'studio-preview-error', message: status.textContent }, '*');
}
window.addEventListener('error', event => error(event.error || event.message));
window.addEventListener('unhandledrejection', event => error(event.reason));

async function render() {
  button.disabled = true;
  download.hidden = true;
  save.hidden = true;
  audio.pause();
  status.removeAttribute('role');
  document.body.dataset.state = 'rendering';
  status.textContent = 'Rendering audio…';
  const previousContext = Tone.getContext();
  let offlineContext;
  try {
    if (typeof composition.default !== 'function') throw new Error('Export a default scheduling function from your Tone.js source.');
    const duration = composition.duration ?? 4;
    const sampleRate = composition.sampleRate ?? 44100;
    const channels = composition.channels ?? 2;
    if (!Number.isFinite(duration) || duration < 0.05 || duration > 300) throw new Error('Export duration as seconds between 0.05 and 300.');
    if (![44100, 48000].includes(sampleRate)) throw new Error('sampleRate must be 44100 or 48000.');
    if (![1, 2].includes(channels)) throw new Error('channels must be 1 or 2.');
    const rendered = await Tone.Offline(async context => {
      offlineContext = context;
      await composition.default({ Tone, transport: context.transport, duration, context });
    }, duration, channels, sampleRate);
    const buffer = rendered.get();
    if (!buffer) throw new Error('Tone.js returned an empty audio buffer.');
    const wave = encodeWav(buffer);
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    waveBlob = new Blob([wave], { type: 'audio/wav' });
    objectUrl = URL.createObjectURL(waveBlob);
    audio.src = objectUrl;
    download.href = objectUrl;
    download.hidden = false;
    save.hidden = window.parent === window;
    const samples = buffer.getChannelData(0);
    const canvas = document.querySelector('canvas');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#f5f5f5';
    ctx.lineWidth = 1;
    ctx.beginPath();
    let peak = 0;
    for (let x = 0; x < canvas.width; x++) {
      const start = Math.floor(x * samples.length / canvas.width);
      const end = Math.max(start + 1, Math.floor((x + 1) * samples.length / canvas.width));
      let minimum = 1, maximum = -1;
      for (let i = start; i < end; i++) {
        minimum = Math.min(minimum, samples[i]);
        maximum = Math.max(maximum, samples[i]);
      }
      peak = Math.max(peak, Math.abs(minimum), Math.abs(maximum));
      ctx.moveTo(x, (1 - maximum) * canvas.height / 2);
      ctx.lineTo(x, (1 - minimum) * canvas.height / 2);
    }
    ctx.stroke();
    document.body.dataset.state = 'ready';
    document.body.dataset.samples = String(buffer.length);
    document.body.dataset.peak = String(peak);
    status.textContent = `${duration.toFixed(2)} s · ${sampleRate.toLocaleString()} Hz · ${channels === 2 ? 'stereo' : 'mono'} · PCM WAV`;
    rendered.dispose();
  } catch (reason) {
    error(reason);
  } finally {
    // Tone.Offline does not restore its global context when a scheduling callback throws.
    Tone.setContext(previousContext);
    offlineContext?.dispose();
    button.disabled = false;
  }
}
button.addEventListener('click', render);
save.addEventListener('click', () => {
  const reader = new FileReader();
  reader.onload = () => window.parent.postMessage({ type: 'studio-export', name: 'composition.wav', mime: 'audio/wav', data: String(reader.result).split(',')[1] }, '*');
  reader.readAsDataURL(waveBlob);
});
render();
