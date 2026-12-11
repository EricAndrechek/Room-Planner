import { useEffect, useId, useRef, type ReactNode, type SyntheticEvent } from 'react';
import { X } from 'lucide-react';
import { useDialogFocus } from '../../hooks/useDialogFocus';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /**
   * Closing now would lose something (typed text, an import or export under way): a tap outside
   * does not close it. The close button and Escape still do.
   */
  keepOpen?: boolean;
}

/** Centered dialog with backdrop; closes on Escape or a tap outside it (see `keepOpen`). */
export function Modal({ isOpen, onClose, title, children, keepOpen = false }: ModalProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  // A tap outside: pressed and released on the backdrop itself (a drag out of the panel, such as
  // selecting text, is not). A touch closes it on touchend, whose click is cancelled: iOS Safari
  // sends no click for a tap on a plain <div> (a replay for issue #69), and a click sent after the
  // dialog is gone would press whatever was under the finger.
  const pressedOutside = useRef(false);
  const closeIfOutside = (e: SyntheticEvent) => {
    const outside = pressedOutside.current && e.target === e.currentTarget;
    pressedOutside.current = false;
    if (!outside) return;
    e.preventDefault();
    if (!keepOpen) onClose();
  };

  // Focus moves in on open, Tab is trapped, Escape closes, focus returns to the trigger.
  useDialogFocus(panelRef, { onClose, active: isOpen });

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="absolute inset-0 z-[100] flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-fade-in"
      onPointerDown={(e) => {
        pressedOutside.current = e.isPrimary && e.target === e.currentTarget;
      }}
      onPointerCancel={() => {
        pressedOutside.current = false;
      }}
      onTouchEnd={closeIfOutside}
      onClick={closeIfOutside}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="bg-white rounded-xl shadow-2xl w-full max-w-md outline-hidden flex flex-col max-h-[90vh] animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center p-4 border-b border-slate-100">
          <h3 id={titleId} className="font-bold text-slate-800">
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-100 rounded-full transition-colors"
            aria-label="Close modal"
          >
            <X className="w-5 h-5 text-slate-500" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}
