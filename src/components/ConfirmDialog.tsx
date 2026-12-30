import { useId, useRef } from 'react'
import { motion, useIsPresent } from 'framer-motion'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { EASE, FADE, RISE, SPRING } from '../shared/motion'

interface ConfirmDialogProps {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  preferCancel?: boolean
  confirmDisabled?: boolean
  onConfirm: () => void
  onCancel: () => void
}

// Inside AnimatePresence it fades out, answering nothing on the way.
export default function ConfirmDialog({
  title = 'Confirm action',
  message,
  confirmLabel = 'Yes',
  cancelLabel = 'Cancel',
  danger = false,
  preferCancel = false,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelButtonRef = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const present = useIsPresent()

  useDialogA11y({
    containerRef: dialogRef,
    onClose: onCancel,
    initialFocusRef: cancelButtonRef,
    active: present,
  })

  return (
    <motion.div
      className="fixed inset-0 z-[100] flex items-end justify-center sm:items-center px-4"
      style={{ paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom))' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: FADE.out, ease: EASE.out } }}
      transition={{ duration: FADE.in, ease: EASE.out }}
      inert={!present || undefined}
      aria-hidden={!present || undefined}
      onClick={onCancel}
    >
      <div className="absolute inset-0" style={{ background: 'rgba(13, 11, 10, 0.6)' }} />

      <motion.div
        ref={dialogRef}
        className="confirm-dialog"
        data-danger={danger || undefined}
        initial={{ y: RISE, opacity: 0, scale: 0.96 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: RISE, opacity: 0, scale: 0.96 }}
        transition={{ type: 'spring', ...SPRING.sheet, opacity: { duration: FADE.in, ease: EASE.out } }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descriptionId}
        tabIndex={-1}
      >
        <h2 id={titleId}>{title}</h2>
        <p id={descriptionId}>{message}</p>
        <div className="confirm-dialog-actions" data-prefer-cancel={preferCancel || undefined}>
          <button ref={cancelButtonRef} type="button" className="dialog-action" data-quiet={!preferCancel || undefined} onClick={onCancel}>
            {cancelLabel}
          </button>
          <motion.button
            type="button"
            className="dialog-action"
            data-quiet={preferCancel || undefined}
            onClick={onConfirm}
            disabled={confirmDisabled}
            whileTap={confirmDisabled ? undefined : { scale: 0.97 }}
          >
            {confirmLabel}
          </motion.button>
        </div>
      </motion.div>
    </motion.div>
  )
}
