import { AnimatePresence } from 'framer-motion'
import ConfirmDialog from './ConfirmDialog'

interface TemplateLaunchConfirmDialogProps {
  open: boolean
  onConfirm: () => void
  onCancel: () => void
}

export default function TemplateLaunchConfirmDialog({
  open,
  onConfirm,
  onCancel,
}: TemplateLaunchConfirmDialogProps) {
  return (
    <AnimatePresence>
      {open && (
        <ConfirmDialog
          title="Replace active session?"
          message="Starting this plan will replace the exercises and sets in your current session."
          confirmLabel="Start plan"
          cancelLabel="Keep current session"
          danger
          onConfirm={onConfirm}
          onCancel={onCancel}
        />
      )}
    </AnimatePresence>
  )
}
