import { useState } from 'react';
import { api, json } from '../api';
import type { Engine } from '../types';

export default function PluginSettings({
  engines,
  errors,
  onRefresh,
}: {
  engines: Engine[];
  errors: { path: string; error: string }[];
  onRefresh: () => Promise<void>;
}) {
  const [manifest, setManifest] = useState(''),
    [adding, setAdding] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState('');
  async function action(id: string, task: () => Promise<unknown>) {
    setBusy(id);
    setError('');
    try {
      await task();
      await onRefresh();
    } catch (err) {
      setError(String(err instanceof Error ? err.message : err));
    } finally {
      setBusy('');
    }
  }
  return (
    <div className="plugin-settings">
      <div className="dialog-actions">
        <p>Ten first-party engines. Install only the tools you need.</p>
        <button className="secondary" onClick={() => setAdding(!adding)}>
          Add manifest
        </button>
        <button className="secondary" onClick={() => void action('refresh', onRefresh)}>
          Refresh
        </button>
      </div>
      {error && (
        <p className="dialog-error" role="alert">
          {error}
        </p>
      )}
      {adding && (
        <section className="settings-section">
          <label>
            Engine manifest JSON
            <textarea
              aria-label="Engine manifest JSON"
              rows={10}
              value={manifest}
              onChange={(e) => setManifest(e.target.value)}
              placeholder={'{"api_version":1,"id":"my-engine",…}'}
            />
          </label>
          <p>
            Registration saves a manifest locally. Running an external engine requires native
            execution approval.
          </p>
          <button
            className="primary"
            disabled={!manifest.trim() || !!busy}
            onClick={() =>
              void action('add', async () => {
                await api('/plugins', json('POST', { manifest: JSON.parse(manifest) }));
                setAdding(false);
                setManifest('');
              })
            }
          >
            Register engine
          </button>
        </section>
      )}
      {engines.map((engine) => (
        <section className="engine-row" key={engine.id}>
          <div className="engine-summary">
            <div className="engine-title">
              <strong>{engine.name}</strong>
              <span className={`availability ${engine.available ? 'available' : 'unavailable'}`}>
                {engine.available ? 'Installed' : 'Unavailable'}
              </span>
              <span className="muted">{engine.kind}</span>
            </div>
            <small>
              {engine.input_extension} → {Object.keys(engine.formats).join(', ')} ·{' '}
              {engine.version ? `Engine ${engine.version}` : 'Version not detected'}
            </small>
            <small>{engine.detail}</small>
            <p>{engine.installation}</p>
            <div className="engine-controls">
              <label>
                <input
                  type="checkbox"
                  checked={engine.enabled !== false}
                  disabled={!!busy}
                  onChange={(e) =>
                    void action(engine.id, () =>
                      api(`/plugins/${engine.id}`, json('PATCH', { enabled: e.target.checked })),
                    )
                  }
                />{' '}
                Enabled
              </label>
              <button
                className="secondary"
                disabled={!!busy}
                onClick={() => {
                  if (
                    confirm(
                      `Run the dependency check for ${engine.name}? The check is native code with your user permissions.`,
                    )
                  )
                    void action(engine.id, () =>
                      api(
                        `/plugins/${engine.id}/health`,
                        json('POST', { approved_native_execution: true }),
                      ),
                    );
                }}
              >
                Check dependencies
              </button>
              {engine.managed_registration && (
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => {
                    if (
                      confirm(
                        'Remove this app-managed plugin registration? Source plugins must be removed from their directory.',
                      )
                    )
                      void action(engine.id, () =>
                        api(`/plugins/${engine.id}`, { method: 'DELETE' }),
                      );
                  }}
                >
                  Remove registration
                </button>
              )}
            </div>
          </div>
        </section>
      ))}
      {errors.length > 0 && (
        <section className="settings-section">
          <h3>Plugin errors</h3>
          {errors.map((item) => (
            <pre key={item.path}>
              {item.path}
              {'\n'}
              {item.error}
            </pre>
          ))}
        </section>
      )}
    </div>
  );
}
