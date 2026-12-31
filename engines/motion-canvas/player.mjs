import { Logger } from '@motion-canvas/core/lib/app/Logger';
import { Player } from '@motion-canvas/core/lib/app/Player';
import { Stage } from '@motion-canvas/core/lib/app/Stage';
import { Vector2 } from '@motion-canvas/core/lib/types/Vector';
import * as animation from 'studio-animation';

const status = document.querySelector('#status');
const play = document.querySelector('#play');
const record = document.querySelector('#record');
const stop = document.querySelector('#stop-record');
const seek = document.querySelector('#seek');
const download = document.querySelector('#download');
const save = document.querySelector('#save-studio');
let player, recorder, recordingBlob, objectUrl, stopTimeout;
let initialized = false;
const stage = new Stage();
const canvas = stage.finalBuffer;
canvas.setAttribute('aria-label', 'Motion Canvas animation');
document.querySelector('#stage').appendChild(canvas);

function error(reason) {
  status.textContent = reason?.message || String(reason);
  status.setAttribute('role', 'alert');
  document.body.dataset.state = 'error';
  if (window.parent !== window) window.parent.postMessage({ type: 'studio-preview-error', message: status.textContent }, '*');
  if (recorder?.state === 'recording') recorder.stop();
  player?.togglePlayback(false);
}
window.addEventListener('error', event => error(event.error || event.message));
window.addEventListener('unhandledrejection', event => error(event.reason));

function saveToStudio(blob, name, mime) {
  const reader = new FileReader();
  reader.onload = () => window.parent.postMessage({ type: 'studio-export', name, mime, data: String(reader.result).split(',')[1] }, '*');
  reader.readAsDataURL(blob);
}

function stopRecording() {
  if (recorder?.state === 'recording') recorder.stop();
}

function seekFrame(frame) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { unsubscribe(); reject(new Error('Timed out while seeking the animation.')); }, 15000);
    const unsubscribe = player.onRender.subscribe(() => {
      if (player.playback.frame !== frame) return;
      unsubscribe();
      clearTimeout(timeout);
      resolve();
    });
    player.requestSeek(frame);
  });
}

async function startRecording() {
  record.disabled = true;
  try {
    if (!window.MediaRecorder || !canvas.captureStream) throw new Error('This browser does not support canvas video recording. PNG snapshots remain available.');
    const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) throw new Error('WebM recording is unavailable in this browser. Use a Chromium or Firefox browser.');
    player.togglePlayback(false);
    await seekFrame(0);
    const stream = canvas.captureStream(player.status.fps);
    const chunks = [];
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8000000 });
    recorder.addEventListener('dataavailable', event => { if (event.data.size) chunks.push(event.data); });
    recorder.addEventListener('error', event => error(event.error || 'Video recording failed.'));
    recorder.addEventListener('stop', () => {
      clearTimeout(stopTimeout);
      stream.getTracks().forEach(track => track.stop());
      player.togglePlayback(false);
      player.toggleLoop(true);
      recordingBlob = new Blob(chunks, { type: 'video/webm' });
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(recordingBlob);
      download.href = objectUrl;
      download.hidden = !recordingBlob.size;
      save.hidden = !recordingBlob.size || window.parent === window;
      document.body.dataset.recordedBytes = String(recordingBlob.size);
      stop.hidden = true;
      record.disabled = false;
      play.disabled = false;
      seek.disabled = false;
      if (document.body.dataset.state !== 'error') status.textContent = recordingBlob.size ? `WebM ready · ${(recordingBlob.size / 1024).toFixed(0)} KB · video only` : 'The browser did not capture video data.';
    });
    download.hidden = true;
    save.hidden = true;
    stop.hidden = false;
    record.disabled = true;
    play.disabled = true;
    seek.disabled = true;
    status.textContent = 'Recording WebM in real time… Keep this preview visible.';
    player.toggleLoop(false);
    recorder.start(100);
    player.togglePlayback(true);
    // Covers user scenes that wait indefinitely for slide/input events.
    stopTimeout = setTimeout(stopRecording, 300000);
  } catch (reason) { record.disabled = false; error(reason); }
}

try {
  const options = animation.settings ?? {};
  const width = options.width ?? 960;
  const height = options.height ?? 540;
  const fps = options.fps ?? 30;
  if (![width, height].every(value => Number.isInteger(value) && value >= 16 && value <= 3840)) throw new Error('Animation width and height must be integers between 16 and 3840.');
  if (!Number.isInteger(fps) || fps < 1 || fps > 60) throw new Error('Animation fps must be an integer between 1 and 60.');
  const exported = animation.default;
  const descriptions = exported?.scenes ?? [exported];
  if (!descriptions.length || descriptions.some(scene => !scene?.klass || typeof scene.config !== 'function')) throw new Error('Export a makeScene2D generator scene, or a makeProject configuration containing scenes.');
  const logger = new Logger();
  logger.onLogged.subscribe(entry => { if (entry.level === 'error') error(entry.message); });
  const project = {
    name: 'Studio animation',
    scenes: descriptions.map((scene, index) => ({ ...scene, name: scene.name ?? `Scene ${index + 1}` })),
    logger,
    experimentalFeatures: false,
    variables: exported?.variables ?? {},
  };
  const settings = { size: new Vector2(width, height), fps, range: [0, Infinity], resolutionScale: 1, audioOffset: 0 };
  stage.configure({ ...settings, background: options.background ?? '#080808', colorSpace: 'srgb' });
  player = new Player(project, settings, { loop: true });
  player.onDurationChanged.subscribe(duration => {
    seek.max = String(Math.max(0, duration - 1));
    document.body.dataset.duration = String(duration / fps);
  });
  player.onStateChanged.subscribe(state => { play.textContent = state.paused ? 'Play' : 'Pause'; });
  player.onRender.subscribe(async () => {
    try {
      await stage.render(player.playback.currentScene, player.playback.previousScene);
      seek.value = String(player.playback.frame);
      document.body.dataset.frame = String(player.playback.frame);
      if (!initialized && document.body.dataset.state !== 'error') {
        initialized = true;
        document.body.dataset.state = 'ready';
        status.textContent = `${width} × ${height} · ${fps} fps · ${(player.playback.duration / fps).toFixed(2)} s`;
        play.disabled = false;
        record.disabled = false;
        seek.disabled = false;
        document.querySelector('#restart').disabled = false;
        document.querySelector('#snapshot').disabled = false;
        player.togglePlayback(true);
      }
      if (recorder?.state === 'recording' && player.playback.frame >= player.playback.duration - 1) stopRecording();
    } catch (reason) { error(reason); }
  });
  play.addEventListener('click', () => player.togglePlayback());
  document.querySelector('#restart').addEventListener('click', () => player.requestSeek(0));
  seek.addEventListener('input', () => { player.togglePlayback(false); player.requestSeek(Number(seek.value)); });
  record.addEventListener('click', startRecording);
  stop.addEventListener('click', stopRecording);
  save.addEventListener('click', () => saveToStudio(recordingBlob, 'animation.webm', 'video/webm'));
  document.querySelector('#snapshot').addEventListener('click', () => {
    canvas.toBlob(blob => {
      if (!blob) return error('Could not export the canvas frame.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `frame-${player.playback.frame}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }, 'image/png');
  });
  window.addEventListener('pagehide', () => { clearTimeout(stopTimeout); stopRecording(); player.deactivate(); });
} catch (reason) { error(reason); }
