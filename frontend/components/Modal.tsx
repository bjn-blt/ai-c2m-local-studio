import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
export default function Modal({
  title,
  onClose,
  children,
  wide = false,
  busy = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  busy?: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    const initial =
      dialog.querySelector<HTMLElement>(
        'input:not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea',
      ) ?? dialog.querySelector<HTMLElement>('button');
    initial?.focus();
    return () => {
      dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);
  return (
    <dialog
      ref={dialogRef}
      className="overlay modal-overlay"
      aria-label={title}
      aria-busy={busy}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const elements = Array.from(
          event.currentTarget.querySelectorAll<HTMLElement>(
            'button, input, textarea, select, a[href], [tabindex]',
          ),
        ).filter(
          (element) =>
            element.tabIndex >= 0 &&
            !element.matches(':disabled') &&
            element.getClientRects().length > 0,
        );
        const first = elements[0],
          last = elements.at(-1);
        if (!first) {
          event.preventDefault();
          event.currentTarget.focus();
          return;
        }
        event.preventDefault();
        const current = elements.indexOf(document.activeElement as HTMLElement);
        const next =
          current < 0
            ? event.shiftKey
              ? last
              : first
            : elements[(current + (event.shiftKey ? -1 : 1) + elements.length) % elements.length];
        next?.focus();
      }}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onMouseDown={(event) => {
        if (!busy && event.target === event.currentTarget) onClose();
      }}
    >
      <section className={`dialog ${wide ? 'dialog-wide' : ''}`}>
        <div className="dialog-title">
          <strong>{title}</strong>
          <button aria-label="Close dialog" disabled={busy} onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        {children}
      </section>
    </dialog>
  );
}
