import type { Ref } from 'react'

export type ActiveSessionSyncStatusValue = 'idle' | 'retrying' | 'failed' | 'conflict' | 'unsaved'

interface ActiveSessionSyncStatusProps {
  status: ActiveSessionSyncStatusValue
  // The save that failed was the one Finish needs, so the retry finishes the workout.
  finishFailed?: boolean
  compact?: boolean
  alertRef?: Ref<HTMLDivElement>
  onRetry: () => void
  onReload: () => void
}

const compactMessage = {
  conflict: 'Loading replaces unsaved changes.',
  retrying: 'Keep this tab open.',
  unsaved: 'Only in this tab. Keep it open.',
  failed: 'Saved on this device only.',
}

export function ActiveSessionSyncStatus({
  status, finishFailed = false, compact = false, alertRef, onRetry, onReload,
}: ActiveSessionSyncStatusProps) {
  if (status === 'idle') return null

  const conflict = status === 'conflict'
  const retrying = status === 'retrying'
  return (
    <div
      className="workout-sync surface-panel mb-4 rounded-[var(--radius-xl)] border p-4"
      role="alert"
      data-compact={compact || undefined}
      ref={alertRef}
      tabIndex={-1}
      style={{ borderColor: 'var(--danger)' }}
    >
      {compact && <p aria-hidden="true" className="text-sm font-semibold text-white">{compactMessage[status]}</p>}
      <p className={compact ? 'sr-only' : 'text-sm font-semibold text-white'}>
        {conflict ? 'The session changed on another device.'
          : finishFailed ? 'Could not finish the workout.'
          : status === 'unsaved' ? 'Your latest changes aren’t saved yet.'
          : 'Could not sync the active session.'}
      </p>
      <p className={compact ? 'sr-only' : 'mt-1 text-sm'} style={{ color: 'var(--muted)' }}>
        {conflict
          ? 'A newer version is available on the server. Loading it will replace unsaved changes on this device.'
          : retrying ? 'Keep this tab open while your workout syncs.'
          : status === 'unsaved' ? 'Your changes are only in this tab. Try again before closing or reloading it.'
          : finishFailed
            ? 'Your sets are saved on this device. Check your connection and try again.'
            : 'Your data is saved on this device. Retry saving or wait for the server to sync.'}
      </p>
      <button
        type="button"
        onClick={conflict ? onReload : onRetry}
        disabled={retrying}
        className="mt-3 rounded-[var(--radius-lg)] px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
        style={{ background: 'var(--primary-gradient)', color: 'var(--accent-foreground)' }}
      >
        {conflict ? 'Load newer version' : retrying ? 'Syncing…' : finishFailed ? 'Try again' : 'Retry sync'}
      </button>
    </div>
  )
}
