'use client';

import { useEffect, useId, useRef } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  // On phones, slide up from the bottom of the screen instead of centering.
  sheetOnMobile?: boolean;
  size?: 'sm' | 'md' | 'lg';
  // Prevent closing with Escape or a backdrop click (for example while saving).
  dismissible?: boolean;
}

// An accessible dialog built on the native <dialog> element, which provides
// focus trapping, Escape to close, inert background content, and focus
// restoration. On small screens it becomes a bottom sheet.
export default function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  sheetOnMobile = true,
  size = 'md',
  dismissible = true,
}: ModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      document.body.classList.add('ui-scroll-locked');
    } else if (!open && dialog.open) {
      dialog.close();
    }
    if (!open) document.body.classList.remove('ui-scroll-locked');
  }, [open]);

  useEffect(() => () => document.body.classList.remove('ui-scroll-locked'), []);

  return (
    <dialog
      aria-describedby={description ? descriptionId : undefined}
      aria-labelledby={titleId}
      className={`ui-modal ui-modal--${size}${sheetOnMobile ? ' ui-modal--sheet' : ''}`}
      onCancel={(event) => {
        // Escape key. Keep React state as the source of truth.
        event.preventDefault();
        if (dismissible) onClose();
      }}
      onClick={(event) => {
        // A click on the dialog element itself (not its contents) is a click
        // on the backdrop.
        if (dismissible && event.target === dialogRef.current) onClose();
      }}
      ref={dialogRef}
    >
      {open ? (
        <div className="ui-modal__panel">
          {sheetOnMobile ? <span aria-hidden="true" className="ui-modal__grabber" /> : null}
          <header className="ui-modal__header">
            <h2 className="ui-modal__title" id={titleId}>{title}</h2>
            {dismissible ? (
              <button aria-label="Close" className="ui-modal__close" onClick={onClose} type="button">
                ×
              </button>
            ) : null}
          </header>
          {description ? (
            <div className="ui-modal__description" id={descriptionId}>{description}</div>
          ) : null}
          {children ? <div className="ui-modal__body">{children}</div> : null}
          {footer ? <footer className="ui-modal__footer">{footer}</footer> : null}
        </div>
      ) : null}
    </dialog>
  );
}
