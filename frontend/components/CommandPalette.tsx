import { useState } from 'react';
import Modal from './Modal';
export type Command = { label: string; shortcut?: string; run: () => void; disabled?: boolean };
export default function CommandPalette({
  commands,
  onClose,
}: {
  commands: Command[];
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const filtered = commands.filter((item) =>
    item.label.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <Modal title="Command palette" onClose={onClose}>
      <input
        autoFocus
        placeholder="Type a command…"
        aria-label="Search commands"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            const first = filtered.find((item) => !item.disabled);
            if (first) {
              onClose();
              first.run();
            }
          }
        }}
      />
      <div className="command-list">
        {filtered.map((item) => (
          <button
            key={item.label}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <span>{item.label}</span>
            <kbd>{item.shortcut}</kbd>
          </button>
        ))}
      </div>
    </Modal>
  );
}
