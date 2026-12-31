import { useState } from 'react';
import Modal from './Modal';
import {
  base64File,
  fileSize,
  pathError,
  type ImportCandidate,
  type ImportWrite,
  type ProjectTree,
} from '../files';

export default function ImportFiles({
  candidates,
  tree,
  onImport,
  onClose,
}: {
  candidates: ImportCandidate[];
  tree: ProjectTree;
  onImport: (writes: ImportWrite[]) => Promise<void>;
  onClose: () => void;
}) {
  const [destination, setDestination] = useState(''),
    [paths, setPaths] = useState<Record<number, string>>({}),
    [choices, setChoices] = useState<Record<string, 'import' | 'replace' | 'skip'>>({}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const folder = destination.replace(/\/+$/, '');
  const rows = candidates.map((candidate, index) => {
    const relative = paths[index] ?? candidate.path;
    const target = (folder ? folder + '/' : '') + relative;
    const existing = tree.files.find((file) => file.path.toLowerCase() === target.toLowerCase());
    const key = `${index}:${target}`;
    const choice = choices[key] || (existing ? 'skip' : 'import');
    const conflict =
      tree.folders.some((item) => item.path.toLowerCase() === target.toLowerCase()) ||
      tree.files.some((item) => target.toLowerCase().startsWith(item.path.toLowerCase() + '/'));
    const problem =
      pathError(target) ||
      (conflict ? 'A folder or parent file blocks this destination.' : '') ||
      (candidate.file.size > tree.limits.max_file_bytes
        ? 'File exceeds the project import limit.'
        : '');
    return { candidate, index, relative, target, existing, key, choice, problem };
  });
  const selected = rows.filter((row) => row.choice !== 'skip');
  const duplicate = selected.some((row, index) =>
    selected
      .slice(0, index)
      .some((other) => other.target.toLowerCase() === row.target.toLowerCase()),
  );
  const total = selected.reduce((sum, row) => sum + row.candidate.file.size, 0);
  const invalid =
    selected.some((row) => !!row.problem || (row.existing && row.choice !== 'replace')) ||
    duplicate ||
    total > tree.limits.max_batch_bytes ||
    candidates.length > 50;
  const submit = async () => {
    if (busy || invalid || !selected.length) return;
    setBusy(true);
    setError('');
    try {
      const writes: ImportWrite[] = [];
      for (const row of selected)
        writes.push({
          path: row.existing?.path || row.target,
          content_base64: await base64File(row.candidate.file),
          ...(row.existing ? { expected_revision: row.existing.revision } : {}),
        });
      await onImport(writes);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  return (
    <Modal
      title="Import project files"
      wide
      busy={busy}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <p>
        Review destination paths before importing. Existing files are skipped unless you explicitly
        choose Replace saved file. Source files and assets keep their relative folders.
      </p>
      <label>
        Destination folder
        <input
          aria-label="Import destination folder"
          placeholder="Project root, or assets/images"
          value={destination}
          disabled={busy}
          onChange={(event) => setDestination(event.target.value)}
        />
      </label>
      <div className="import-table" role="table" aria-label="Files to import">
        <div className="import-table-heading" role="row">
          <span>File / destination</span>
          <span>Action</span>
        </div>
        {rows.map((row) => (
          <div className="import-row" role="row" key={row.index}>
            <div>
              <span className="import-source">
                {row.candidate.path} · {fileSize(row.candidate.file.size)}
              </span>
              <input
                aria-label={`Destination for ${row.candidate.path}`}
                value={row.relative}
                disabled={busy}
                onChange={(event) =>
                  setPaths((current) => ({ ...current, [row.index]: event.target.value }))
                }
              />
              <small title={row.target}>
                {row.target}
                {row.existing ? ' · already exists' : ''}
              </small>
              {row.problem && <small role="alert">{row.problem}</small>}
            </div>
            <select
              aria-label={`Action for ${row.candidate.path}`}
              disabled={busy}
              value={row.choice}
              onChange={(event) =>
                setChoices((current) => ({
                  ...current,
                  [row.key]: event.target.value as 'import' | 'replace' | 'skip',
                }))
              }
            >
              {!row.existing && <option value="import">Import</option>}
              {row.existing && <option value="replace">Replace saved file</option>}
              <option value="skip">Skip</option>
            </select>
          </div>
        ))}
      </div>
      {duplicate && (
        <p role="alert" className="dialog-error">
          Two selected files have the same destination. Rename or skip one.
        </p>
      )}
      {total > tree.limits.max_batch_bytes && (
        <p role="alert" className="dialog-error">
          This import exceeds {fileSize(tree.limits.max_batch_bytes)}. Import a smaller batch.
        </p>
      )}
      {candidates.length > 50 && (
        <p role="alert" className="dialog-error">
          Import at most 50 files at a time.
        </p>
      )}
      {error && (
        <p role="alert" className="dialog-error">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <span>
          {selected.length} selected · {fileSize(total)}
        </span>
        <button className="secondary" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button
          className="primary"
          disabled={busy || invalid || !selected.length}
          onClick={() => void submit()}
        >
          {busy
            ? 'Importing…'
            : `Import ${selected.length} file${selected.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </Modal>
  );
}
