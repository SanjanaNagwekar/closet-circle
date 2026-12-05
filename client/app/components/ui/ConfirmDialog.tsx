'use client';

import Modal from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  // "danger" styles the confirm button for destructive or irreversible actions.
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  return (
    <Modal
      description={description}
      dismissible={!busy}
      footer={(
        <>
          <button className="ui-button ui-button--ghost" disabled={busy} onClick={onCancel} type="button">
            {cancelLabel}
          </button>
          <button
            autoFocus
            className={`ui-button ${tone === 'danger' ? 'ui-button--danger' : 'ui-button--primary'}`}
            disabled={busy}
            onClick={onConfirm}
            type="button"
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      )}
      onClose={onCancel}
      open={open}
      size="sm"
      title={title}
    />
  );
}
