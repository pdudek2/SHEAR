import { ActionFeedback } from './ActionFeedback'

export type TemplateSaveState =
  | 'new-pristine'
  | 'dirty'
  | 'saving'
  | 'error'
  | 'persisted-clean'

export interface TemplateSaveDockProps {
  state: TemplateSaveState
  canSubmit: boolean
  errorMessage?: string
  onReload?: () => void
  onRetry?: () => void
  onDismissError?: () => void
  // Why Save is unavailable, shown in place of the status.
  hint?: string
}

const statusLabels: Record<Exclude<TemplateSaveState, 'error' | 'new-pristine'>, string> = {
  dirty: 'Unsaved changes',
  saving: 'Saving',
  'persisted-clean': 'All changes saved',
}

export default function TemplateSaveDock({
  state,
  canSubmit,
  errorMessage,
  onReload,
  onRetry,
  onDismissError,
  hint,
}: TemplateSaveDockProps) {
  if (state === 'persisted-clean') return <button type="submit" disabled>Save plan</button>

  const saving = state === 'saving'
  const hasError = state === 'error'
  const label = saving ? 'Saving…' : 'Save plan'

  return (
    <div className="template-save-dock" data-state={state} data-testid="template-save-dock">
      {hasError && onReload && <div role="alert" className="template-save-dock-feedback">
        <span>{errorMessage}</span><button type="button" onClick={onReload}>Reload</button>
      </div>}
      {hasError && !onReload && errorMessage && (
        <ActionFeedback
          status="error"
          message={errorMessage}
          onRetry={onRetry}
          onDismiss={onDismissError}
          className="template-save-dock-feedback"
        />
      )}
      <div className="template-save-dock-panel">
        {!hasError && (hint || state !== 'new-pristine') && (
          <span className="template-save-dock-status" role="status" aria-live="polite">
            {hint ?? (state !== 'new-pristine' && statusLabels[state])}
          </span>
        )}
        <button
          type="submit"
          disabled={!canSubmit || saving || hasError}
          className="planner-primary-action mobile-touch-target disabled:opacity-60"
        >
          {label}
        </button>
      </div>
    </div>
  )
}
