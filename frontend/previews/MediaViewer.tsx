import { useEffect, useRef, useState } from 'react';
import type { ViewerProps } from '../preview';

export default function MediaViewer({ artifact, kind }: ViewerProps & { kind: 'video' | 'audio' }) {
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [error, setError] = useState('');
  const [duration, setDuration] = useState(0);
  const [waveform, setWaveform] = useState<number[]>([]);
  useEffect(() => {
    if (kind !== 'audio' || artifact.size > 20 * 1024 * 1024 || !window.OfflineAudioContext) return;
    const controller = new AbortController();
    let disposed = false;
    const decode = async () => {
      try {
        const response = await fetch(artifact.url, { signal: controller.signal });
        if (!response.ok) return;
        const data = await response.arrayBuffer();
        if (data.byteLength > 20 * 1024 * 1024 || disposed) return;
        const context = new OfflineAudioContext(1, 1, 44100);
        const buffer = await context.decodeAudioData(data);
        if (disposed) return;
        const samples = buffer.getChannelData(0);
        const bars = Array.from({ length: 100 }, (_, index) => {
          const start = Math.floor((index * samples.length) / 100),
            end = Math.floor(((index + 1) * samples.length) / 100);
          let peak = 0;
          for (let sample = start; sample < end; sample++)
            peak = Math.max(peak, Math.abs(samples[sample]));
          return peak;
        });
        setWaveform(bars);
      } catch {
        /* Native audio playback remains available when waveform decoding is unsupported. */
      }
    };
    void decode();
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [artifact.url, artifact.size, kind]);
  const durationLabel = `${Math.floor(duration / 60)}:${Math.floor(duration % 60)
    .toString()
    .padStart(2, '0')}`;
  const fullscreen = async () => {
    try {
      if (document.fullscreenElement === stage.current) await document.exitFullscreen();
      else await stage.current?.requestFullscreen();
    } catch {
      setError('Fullscreen is unavailable in this browser.');
    }
  };
  return (
    <div className="media-viewer" ref={stage}>
      <div className="viewer-toolbar">
        <label className="playback-speed">
          Speed{' '}
          <select
            aria-label="Playback speed"
            value={speed}
            onChange={(event) => {
              const value = Number(event.target.value);
              setSpeed(value);
              if (media.current) media.current.playbackRate = value;
            }}
          >
            {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        <button
          aria-pressed={loop}
          className={loop ? 'active' : ''}
          onClick={() => setLoop((value) => !value)}
        >
          Loop
        </button>
        {duration > 0 && <span className="viewer-hint">{durationLabel}</span>}
        <span className="spacer" />
        {kind === 'video' && <button onClick={() => void fullscreen()}>Fullscreen ⛶</button>}
      </div>
      <div className={`media-stage ${kind === 'audio' ? 'audio-stage' : ''}`}>
        {kind === 'audio' && (
          <div className="audio-artwork" aria-hidden="true">
            <span>≋</span>
            <strong>AUDIO</strong>
          </div>
        )}
        {!!waveform.length && (
          <svg
            className="audio-waveform"
            viewBox="0 0 400 60"
            role="img"
            aria-label="Audio waveform"
          >
            {waveform.map((peak, index) => (
              <rect
                key={index}
                x={index * 4}
                y={30 - Math.max(1, peak * 28)}
                width={2}
                height={Math.max(2, peak * 56)}
                rx={1}
              />
            ))}
          </svg>
        )}
        {kind === 'video' ? (
          <video
            ref={media}
            src={artifact.url}
            controls
            loop={loop}
            playsInline
            preload="metadata"
            onLoadedMetadata={(event) =>
              setDuration(
                Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0,
              )
            }
            onError={() =>
              setError(
                'This video cannot be played in this browser. Export it to play in your preferred application.',
              )
            }
          />
        ) : (
          <audio
            ref={media}
            src={artifact.url}
            controls
            loop={loop}
            preload="metadata"
            onLoadedMetadata={(event) =>
              setDuration(
                Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0,
              )
            }
            onError={() =>
              setError(
                'This audio cannot be played in this browser. Export it to play in your preferred application.',
              )
            }
          />
        )}
        {error && (
          <p className="viewer-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
