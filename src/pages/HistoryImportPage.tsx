import { useId, useMemo, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { Link } from 'react-router-dom'
import { FileUp } from 'lucide-react'
import ExercisePicker from '../components/ExercisePicker'
import CreateExerciseForm from '../components/CreateExerciseForm'
import { startExerciseInput } from '../shared/exerciseDraft'
import { useUserExercises } from '../hooks/useUserExercises'
import { useUnsavedChangesGuard } from '../hooks/useUnsavedChangesGuard'
import ConfirmDialog from '../components/ConfirmDialog'
import { pluralize } from '../lib/pluralize'
import { createUserExercise } from '../lib/userExercisesService'
import { getExistingWorkoutDays } from '../lib/historyImportDays'
import { importHistory, undoHistoryImport, type ImportRun } from '../lib/historyImportRun'
import type { ExerciseRef } from '../shared/exerciseMatch'
import { historyNames, importRequestWorkouts, localDay, readHistoryCsv, startedAtOf, type ImportWorkout, type ParsedHistory } from '../shared/historyCsv'
import { useAuthStore } from '../store/authStore'
import { useDashboardStore } from '../store/dashboardStore'
import { useProfileStore } from '../store/profileStore'
import type { UserExerciseInput } from '../lib/userExercisesService'

const SKIP_LABELS = { notDone: 'Not done', unread: 'Could not be read', tooMany: 'More sets or exercises than a workout holds' }

type Choice = { include: boolean; withChecks: boolean }
type Phase =
  | { kind: 'review' }
  | { kind: 'reading' }
  | { kind: 'importing'; done: number; total: number }
  | { kind: 'failed'; message: string }
  | { kind: 'done'; pending: number }
  | { kind: 'undoing'; done: number; total: number }
  | { kind: 'undoFailed'; left: number; keptEdited: number }
  | { kind: 'undone'; keptEdited: number }

const dateLabel = (workout: ImportWorkout) => new Date(startedAtOf(workout)).toLocaleDateString('en-US', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

// Sheets saved by Polish Excel are Windows-1250, not UTF-8.
async function fileText(picked: File): Promise<string> {
  const bytes = await picked.arrayBuffer()
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1250').decode(bytes)
  }
}

export default function HistoryImportPage() {
  const { user } = useAuthStore()
  return user ? <ImportReview key={user.uid} uid={user.uid} /> : null
}

function ImportReview({ uid }: { uid: string }) {
  const units = useProfileStore((store) => store.profile?.units)
  const { state: userExercisesState, retry: retryUserExercises, updateExercises } = useUserExercises(uid)
  const [file, setFile] = useState<{ importId: string; name: string; history: ParsedHistory; existingDays: Set<string> } | null>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [mapping, setMapping] = useState<Record<string, ExerciseRef | null>>({})
  const [choices, setChoices] = useState<Record<string, Choice>>({})
  const [resolving, setResolving] = useState<{ name: string; mode: 'choose' | 'create' } | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'review' })
  const [run, setRun] = useState<ImportRun>(() => new Map())
  const inputId = useId()

  // Own exercises decide which names match, so a failed load stops the page instead of looking like none.
  const ready = userExercisesState.status === 'success' && Boolean(units)
  const ownExercises = useMemo(() => userExercisesState.status === 'success'
    ? userExercisesState.data.map((exercise) => ({ exerciseId: exercise.id, exerciseSource: 'user' as const, name: exercise.name, muscles: exercise.muscles }))
    : [], [userExercisesState])
  const sending = phase.kind === 'importing' || phase.kind === 'undoing'
  const busy = sending || phase.kind === 'reading'
  const locked = busy || run.size > 0
  const canChooseFile = ready && !locked
  const fileLabel = file && !locked ? `Choose another file · ${file.name}` : file?.name ?? 'Choose a CSV file'
  const unfinished = (phase.kind === 'failed' || phase.kind === 'undoFailed') && run.size > 0
  const guard = useUnsavedChangesGuard(sending || unfinished)

  async function readFile(picked: File) {
    if (!units || !canChooseFile) return
    setFile(null)
    setFileError(null)
    setPhase({ kind: 'reading' })
    try {
      const result = readHistoryCsv(await fileText(picked), units)
      if (!result.ok) { setFileError(result.error); return }
      // Read now, not on page load, so workouts imported a moment ago count as already in SHEAR.
      const existingDays = await getExistingWorkoutDays(uid, result.history.workouts)
      const names = historyNames(result.history, ownExercises)
      setFile({ importId: crypto.randomUUID(), name: picked.name, history: result.history, existingDays })
      setMapping(Object.fromEntries(names.map((entry) => [entry.name, entry.match.status === 'matched' ? entry.match.exercise : null])))
      setChoices(Object.fromEntries(result.history.workouts.map((workout) => [workout.key, { include: !existingDays.has(localDay(startedAtOf(workout))), withChecks: false }])))
    } catch {
      setFileError('Could not read your workouts in SHEAR, so days already there cannot be found. Check your connection and choose the file again.')
    } finally {
      setPhase({ kind: 'review' })
    }
  }

  // Names the file left open come first, then the most used; the order does not move as the user chooses.
  const names = useMemo(() => (file ? historyNames(file.history, ownExercises) : []).sort((a, b) => Number(a.match.status === 'matched') - Number(b.match.status === 'matched') || b.sets - a.sets), [file, ownExercises])
  const open = names.filter((entry) => !mapping[entry.name]).length
  const requests = useMemo(() => file ? importRequestWorkouts(file.history, (name) => mapping[name] ?? null, (workout) => choices[workout.key] ?? { include: false, withChecks: false }) : [], [file, mapping, choices])
  const setCount = requests.reduce((sum, workout) => sum + workout.exercises.reduce((total, exercise) => total + exercise.sets.length, 0), 0)

  async function runImport() {
    if (!file || busy || open || !requests.length) return
    const result = await importHistory(uid, file.importId, requests, run, (done, total) => setPhase({ kind: 'importing', done, total }))
    if (result.run.size > run.size) useDashboardStore.getState().invalidateWorkoutResults(uid)
    setRun(result.run)
    setPhase(result.phase)
    if (result.phase.kind === 'done') window.scrollTo({ top: 0 })
  }

  async function undo() {
    if (!file || busy || !run.size) return
    const { left, keptEdited } = await undoHistoryImport(uid, file.importId, run, (done, total) => setPhase({ kind: 'undoing', done, total }))
    if (left.size < run.size) useDashboardStore.getState().invalidateWorkoutResults(uid)
    const totalKept = keptEdited + (phase.kind === 'undoFailed' ? phase.keptEdited : 0)
    setRun(left)
    setPhase(left.size ? { kind: 'undoFailed', left: left.size, keptEdited: totalKept } : { kind: 'undone', keptEdited: totalKept })
    window.scrollTo({ top: 0 })
  }

  async function createForName(input: UserExerciseInput) {
    if (!resolving) return
    const name = resolving.name
    const created = await createUserExercise(uid, input)
    if (useAuthStore.getState().user?.uid !== uid) return
    updateExercises(uid, (current) => [created, ...current])
    setMapping((current) => ({ ...current, [name]: { exerciseId: created.id, exerciseSource: 'user', name: created.name } }))
    setResolving(null)
  }

  const kept = phase.kind === 'undoFailed' || phase.kind === 'undone' ? phase.keptEdited : 0
  const keptNotice = kept > 0 && <p>We kept {kept} {pluralize(kept, 'workout', 'workouts')} you edited after import.</p>
  const resolvingName = names.find((entry) => entry.name === resolving?.name)

  return (
    <div className="workbench-page history-import-page">
      <section className="planner-header plans-header">
        <div className="plans-header-title"><h1>Import history</h1></div>
      </section>

      {(phase.kind === 'done' || phase.kind === 'undone' || phase.kind === 'undoing' || phase.kind === 'undoFailed') ? (
        <section className="history-import-result" aria-live="polite">
          {phase.kind === 'done' && <>
            <h2>{run.size} {pluralize(run.size, 'workout', 'workouts')} imported</h2>
            <p>{phase.pending
              ? `History has them all. ${phase.pending} ${pluralize(phase.pending, 'is', 'are')} not in Progress and records yet: open ${pluralize(phase.pending, 'it', 'them')} in History to sync.`
              : 'History, Progress and your records now include them.'}</p>
            <div className="history-import-actions">
              <Link to="/history" className="planner-primary-action">View history</Link>
              <button type="button" className="planner-secondary-action" onClick={() => { void undo() }}>Undo import</button>
            </div>
          </>}
          {phase.kind === 'undoFailed' && <>
            <h2>Undo stopped</h2>
            {keptNotice}
            <p>Could not confirm removal of {phase.left} {pluralize(phase.left, 'workout', 'workouts')}.</p>
            <div className="history-import-actions">
              <button type="button" className="planner-primary-action" onClick={() => { void undo() }}>Try undo again</button>
              <Link to="/history" className="planner-secondary-action">View history</Link>
            </div>
          </>}
          {phase.kind === 'undoing' && <p>Removing imported workouts… {phase.done} of {phase.total}</p>}
          {phase.kind === 'undone' && <>
            <h2>{kept ? 'Undo complete' : 'Import undone'}</h2>
            {keptNotice || <p>The imported workouts were removed.</p>}
            <div className="history-import-actions"><Link to="/history" className="planner-primary-action">View history</Link></div>
          </>}
        </section>
      ) : (
        <>
          <section className="history-import-pick">
            <p className="history-import-help">One row per set with a date, the exercise, reps and weight. Columns are found by their names in English or Polish, so a sheet from Notion or another app works as it is.</p>
            {userExercisesState.status === 'error' ? (
              <div className="planner-status" role="alert">
                <p>Could not load your own exercises, so names from the file cannot be matched to them.</p>
                <button type="button" className="planner-secondary-action" onClick={retryUserExercises}>Try again</button>
              </div>
            ) : (
              <label htmlFor={inputId} className={`${file ? 'planner-secondary-action' : 'planner-primary-action'} history-import-file`} aria-disabled={!canChooseFile || undefined}>
                <FileUp size={16} aria-hidden="true" />
                {!ready ? 'Loading your exercises…' : phase.kind === 'reading' ? 'Reading the file…' : fileLabel}
                <input id={inputId} type="file" accept=".csv,text/csv,text/plain" className="sr-only" disabled={!canChooseFile}
                  onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) void readFile(picked) }} />
              </label>
            )}
            {fileError && <p className="history-import-error" role="alert">{fileError}</p>}
          </section>

          {file && <>
            <section className="history-import-section" aria-labelledby="history-import-names">
              <h2 id="history-import-names">Exercises</h2>
              <p className="history-import-help">Each name from the file once. The exercise you pick here is used for all its sets.</p>
              <ul className="history-import-list">
                {names.map((entry) => {
                  const chosen = mapping[entry.name]
                  return (
                    <li key={entry.name} className="history-import-row">
                      <div className="min-w-0">
                        <p className="history-import-name">{entry.name}</p>
                        <p className="template-exercise-detail">
                          {entry.sets} {pluralize(entry.sets, 'set', 'sets')} · {chosen ? <>as <strong>{chosen.name}</strong></> : <strong>{entry.match.status === 'generic' ? 'Which exercise?' : 'Not in the library'}</strong>}
                        </p>
                      </div>
                      <div className="history-import-row-actions">
                        <button type="button" className={chosen ? 'template-exercise-create' : 'planner-secondary-action'} disabled={locked} onClick={() => setResolving({ name: entry.name, mode: 'choose' })}>{chosen ? 'Change' : 'Choose exercise'}</button>
                        {!chosen && <button type="button" className="template-exercise-create" disabled={locked} onClick={() => setResolving({ name: entry.name, mode: 'create' })}>Create “{entry.name}”</button>}
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>

            <section className="history-import-section" aria-labelledby="history-import-workouts">
              <h2 id="history-import-workouts">Workouts</h2>
              <ul className="history-import-list">
                {file.history.workouts.map((workout) => {
                  const choice = choices[workout.key] ?? { include: false, withChecks: false }
                  const sets = workout.exercises.flatMap((exercise) => exercise.sets)
                  const checks = sets.filter((set) => set.check).length
                  const duplicate = file.existingDays.has(localDay(startedAtOf(workout)))
                  const set = (next: Partial<Choice>) => setChoices((current) => ({ ...current, [workout.key]: { ...choice, ...next } }))
                  return (
                    <li key={workout.key} className="history-import-row">
                      <label className="history-import-workout">
                        <input type="checkbox" checked={choice.include} disabled={locked} onChange={(event) => set({ include: event.target.checked })} />
                        <span className="min-w-0">
                          <span className="history-import-name">{dateLabel(workout)}{workout.label ? ` · ${workout.label}` : ''}</span>
                          <span className="template-exercise-detail">
                            {duplicate && <strong>Already in SHEAR · </strong>}
                            {workout.exercises.length} {pluralize(workout.exercises.length, 'exercise', 'exercises')} · {sets.length - (choice.withChecks ? 0 : checks)} {pluralize(sets.length, 'set', 'sets')}
                          </span>
                        </span>
                      </label>
                      {checks > 0 && (
                        <label className="history-import-check">
                          <input type="checkbox" checked={choice.withChecks} disabled={locked || !choice.include} onChange={(event) => set({ withChecks: event.target.checked })} />
                          <span><strong>Check</strong> {checks} {pluralize(checks, 'set', 'sets')} marked to verify in the file</span>
                        </label>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>

            {file.history.skipped.length > 0 && (
              <details className="history-import-section">
                <summary>{file.history.skipped.length} {pluralize(file.history.skipped.length, 'row was', 'rows were')} not imported</summary>
                <ul className="history-import-skipped">
                  {file.history.skipped.map((entry) => (
                    <li key={entry.line}><span>Line {entry.line}</span> {SKIP_LABELS[entry.reason]} · <code>{entry.source}</code></li>
                  ))}
                </ul>
              </details>
            )}

            <div className="history-import-submit">
              <p className="history-import-hint" aria-live="polite">
                {phase.kind === 'importing' ? `Importing… ${phase.done} of ${phase.total} workouts`
                  : phase.kind === 'failed' ? phase.message
                    : open ? `Choose ${open} ${pluralize(open, 'exercise', 'exercises')} to import`
                      : `${requests.length} ${pluralize(requests.length, 'workout', 'workouts')} · ${setCount} ${pluralize(setCount, 'set', 'sets')}`}
              </p>
              <div className="history-import-actions">
                {phase.kind === 'failed' && run.size > 0 && <button type="button" className="planner-secondary-action" onClick={() => { void undo() }}>Undo import</button>}
                <button type="button" className="planner-primary-action" disabled={busy || open > 0 || requests.length === 0} onClick={() => { void runImport() }}>
                  {phase.kind === 'failed' ? 'Try again' : `Import ${requests.length} ${pluralize(requests.length, 'workout', 'workouts')}`}
                </button>
              </div>
            </div>
          </>}
        </>
      )}

      <AnimatePresence>
        {guard.blocked && (
          <ConfirmDialog
            title={phase.kind === 'undoing' ? 'Removing workouts' : sending ? 'Importing workouts' : 'Leave import?'}
            message={sending
              ? 'Wait until SHEAR finishes this step before leaving.'
              : unfinished
                ? 'Some workouts may already be in your history. Stay to retry or finish undoing this import.'
                : phase.kind === 'done' ? 'You can only undo this import from here.' : 'You can now leave this page.'}
            cancelLabel="Stay"
            confirmLabel="Leave"
            confirmDisabled={sending}
            danger={unfinished}
            onCancel={guard.reset}
            onConfirm={guard.proceed}
          />
        )}
      </AnimatePresence>

      <ExercisePicker
        open={resolving?.mode === 'choose' && Boolean(resolvingName)}
        title={resolvingName ? `Choose for “${resolvingName.name}”` : undefined}
        suggestions={resolvingName && resolvingName.match.status !== 'matched' ? resolvingName.match.suggestions : undefined}
        userExercisesState={userExercisesState}
        onRetryUserExercises={retryUserExercises}
        onClose={() => setResolving(null)}
        onSelect={(exerciseId, exerciseName, source) => {
          if (resolving) setMapping((current) => ({ ...current, [resolving.name]: { exerciseId, exerciseSource: source, name: exerciseName } }))
          setResolving(null)
        }}
      />
      <AnimatePresence>
        {resolving?.mode === 'create' && (
          <CreateExerciseForm
            mode="create"
            initialValue={startExerciseInput(resolving.name)}
            onSubmit={createForName}
            onClose={() => setResolving(null)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
