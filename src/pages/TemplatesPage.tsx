import { usePlanTarget } from '../hooks/usePlanTarget'
import { useUserExercises } from '../hooks/useUserExercises'
import { dayMinutes } from '../shared/coachPreview'
import { planDayName } from '../shared/planDay'
import { planCounts, dayCounts, planWeight, selectDay } from '../shared/planOverview'
import '../plans.css'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, ChevronRight, ChevronUp, Ellipsis, Pencil, Plus, Share2, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import BottomSheet from '../components/BottomSheet'
import ConfirmDialog from '../components/ConfirmDialog'
import TemplateLaunchConfirmDialog from '../components/TemplateLaunchConfirmDialog'
import { ActionFeedback } from '../components/ActionFeedback'
import { Bone, Button, PageSkeleton } from '../components/ui'
import { useTemplateWorkoutLaunch } from '../hooks/useTemplateWorkoutLaunch'
import { useAuthStore } from '../store/authStore'
import {
  deleteTemplate,
  getTemplates,
  type WorkoutTemplate,
} from '../lib/templateService'
import { pluralize } from '../lib/pluralize'
import PastePlanSheet from '../components/PastePlanSheet'
import { useStarterPlan } from '../hooks/useStarterPlan'
import { starterPlanInput } from '../shared/planImport'
import { planToText } from '../shared/planText'
import type { WeightUnits } from '../shared/weightUnits'
import { useProfileStore } from '../store/profileStore'
import { TrainSubNav } from '../components/TrainSubNav'

const STARTER = starterPlanInput()

async function sharePlan(template: WorkoutTemplate, units: WeightUnits) {
  const text = planToText({ name: template.name, days: template.days }, units)
  if (navigator.share) {
    try {
      await navigator.share({ title: template.name, text })
      return
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
    }
  }
  try {
    await navigator.clipboard.writeText(text)
    toast.success('Plan copied as text')
  } catch {
    toast.error('Could not copy the plan.')
  }
}

interface TemplateDeleteOperation {
  target: WorkoutTemplate
  status: 'pending' | 'error'
}

function TemplatesLoadingSkeleton() {
  return (
    <>
    <TrainSubNav current="/templates" />
    <PageSkeleton label="Loading plans..." className="workbench-page plans-page">
      <section className="planner-header plans-header">
        <div className="plans-header-title">
          <h1>Plans</h1>
        </div>
        <div className="planner-header-actions">
          <Bone width="5.5rem" height="2.75rem" />
          <Bone width="7.5rem" height="2.75rem" />
        </div>
      </section>
      {[0, 1].map((plan) => (
        <div key={plan} style={{ display: 'grid', gap: '0.6rem', paddingBlock: '1.25rem', borderBottom: '1px solid var(--border)' }}>
          <Bone width="min(16rem, 65%)" height="1.3rem" />
          <Bone width="8rem" height="0.75rem" />
          <Bone height="10rem" style={{ marginTop: '0.4rem', borderRadius: 'var(--radius-xl)' }} />
        </div>
      ))}
    </PageSkeleton>
    </>
  )
}

export default function TemplatesPage() {
  const { user } = useAuthStore()
  const { profile } = useProfileStore()
  const navigate = useNavigate()
  const {
    pendingLaunch,
    launchOperation,
    launchingTemplateId,
    requestTemplateLaunch,
    confirmTemplateLaunch,
    cancelTemplateLaunch,
    retryTemplateLaunch,
    dismissTemplateLaunchError,
  } = useTemplateWorkoutLaunch(user?.uid)

  const [templates, setTemplates] = useState<WorkoutTemplate[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [deleteTarget, setDeleteTarget] = useState<WorkoutTemplate | null>(null)
  const [moreTarget, setMoreTarget] = useState<WorkoutTemplate | null>(null)
  const [deleteOperation, setDeleteOperation] = useState<TemplateDeleteOperation | null>(null)
  const [expandedTemplateId, setExpandedTemplateId] = useState<string | null>(null)
  const [pasting, setPasting] = useState(false)
  const starter = useStarterPlan((created) => setTemplates((prev) => [created, ...prev]))

  useEffect(() => {
    if (!user) return
    let cancelled = false

    getTemplates(user.uid)
      .then((nextTemplates) => {
        if (cancelled) return
        setTemplates(nextTemplates)
        setError(false)
      })
      .catch(() => {
        if (cancelled) return
        toast.error('Could not load plans.')
        setError(true)
      })

      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [loadAttempt, user])

  function handleRetryLoad() {
    setError(false)
    setLoading(true)
    setLoadAttempt((value) => value + 1)
  }

  const { target } = usePlanTarget(user?.uid, templates)
  const { exercises } = useUserExercises(user?.uid ?? null)
  const { setActivePlan } = useProfileStore()
  const [folded, fold] = useState(false)
  const [creating, create] = useState(false)
  const [preview, show] = useState<{ template: WorkoutTemplate; index: number } | null>(null)
  const active = templates.find(t => t.id === target?.templateId)
  const others = templates.filter(t => t !== active)
  const day = preview?.template.days[preview.index]
  const units = profile?.units ?? 'kg'

  async function runTemplateDelete(target: WorkoutTemplate) {
    setDeleteOperation({ target, status: 'pending' })
    try {
      await deleteTemplate(target.id)
      setTemplates((prev) => prev.filter((template) => template.id !== target.id))
      setDeleteOperation(null)
      toast.success('Plan deleted')
    } catch {
      setDeleteOperation({ target, status: 'error' })
      toast.error('Could not delete the plan.')
    }
  }

  function handleDeleteConfirmed() {
    if (!deleteTarget || deleteOperation) return
    const target = deleteTarget
    setDeleteTarget(null)
    void runTemplateDelete(target)
  }

  function requestTemplateDelete(target: WorkoutTemplate) {
    if (deleteOperation) return
    setDeleteTarget(target)
  }

  function retryTemplateDelete() {
    if (!deleteOperation || deleteOperation.status !== 'error') return
    void runTemplateDelete(deleteOperation.target)
  }

  if (loading) {
    return <TemplatesLoadingSkeleton />
  }

  return (
    <>
      <div className="pl-page">
        <TrainSubNav current="/templates" />
        <h1 className="sr-only">Plans</h1>
        <span className="sr-only" aria-label="Plan summary">{templates.length} {pluralize(templates.length, 'plan', 'plans')}</span>
        {templates.length === 0 && !error && <div className="pl-shelf">
          <button className="planner-primary-action" onClick={() => setPasting(true)}>Paste a plan</button>
          <button onClick={() => create(true)}><Plus size={18}/> New plan</button>
        </div>}
        <AnimatePresence mode="popLayout">
        {error ? (
          <motion.div
            className="planner-status"
            role="alert"
            initial={false}
            animate={{ opacity: 1 }}
          >
            <p className="text-lg font-semibold text-white">Could not load plans</p>
            <p className="mx-auto mt-2 max-w-md text-sm leading-6" style={{ color: 'var(--muted)' }}>
              Check your connection and try again without reloading the page.
            </p>
            <Button type="button" className="mt-6 min-w-[12rem]" onClick={handleRetryLoad}>
              Try again
            </Button>
          </motion.div>
        ) : templates.length === 0 ? (
          <motion.section
            className="planner-empty-state"
            initial={false}
            animate={{ opacity: 1 }}
          >
            <div className="planner-empty-copy">
              <div>
                <h2>You have no plans yet</h2>
                <p>
                  Paste the plan you already follow, start from ours, or build one. Start any day with one click.
                </p>
              </div>
            </div>

            <div className="planner-empty-example">
              <div>
                <span>Starter plan</span>
                <strong>{STARTER.name} · {STARTER.days.length} days</strong>
              </div>
              <ol>
                {STARTER.days.map((day) => (
                  <li key={day.name}>
                    <strong>{day.name}</strong>
                    <span>{day.exercises.map((exercise) => exercise.name).join(' · ')}</span>
                  </li>
                ))}
              </ol>
              <button type="button" className="planner-secondary-action planner-starter-use" onClick={() => { void starter.create() }} disabled={starter.saving}>
                {starter.saving ? 'Adding…' : 'Use the starter plan'}
              </button>
            </div>
          </motion.section>
        ) : (
          <div className="pl-list">
            {[active, undefined, ...others].map((template, position) => {
              if (!template) return position === 0 ? null : <div key="shelf" className="pl-shelf">
                <span>{active ? 'Other plans' : 'Plans'}</span>
                <button onClick={() => create(true)}><Plus size={18}/> New plan</button>
              </div>
              const featured = template === active
              const expanded = featured ? !folded : expandedTemplateId === template.id
              const singleDay = template.days.length === 1
              const templateLaunchOperation = launchOperation?.target.template.id === template.id
                ? launchOperation
                : null
              const isTemplateLaunching = templateLaunchOperation?.status === 'pending'
              const launchErrorId = `template-launch-error-${template.id}`
              const templateDeleteOperation = deleteOperation?.target.id === template.id
                ? deleteOperation
                : null
              const isTemplateDeleting = templateDeleteOperation?.status === 'pending'
              const deleteFeedbackId = `template-delete-feedback-${template.id}`
              const feedbackDescription = [
                templateLaunchOperation?.status === 'error' ? launchErrorId : null,
                templateDeleteOperation?.status === 'error' ? deleteFeedbackId : null,
              ].filter(Boolean).join(' ') || undefined
              const isLaunchingControl = (requestKey: string) => (
                isTemplateLaunching
                && templateLaunchOperation.target.requestKey === requestKey
              )
              const title = singleDay ? (template.days[0]!.exercises.length ? 'Open ' + template.name : 'Edit ' + template.name + ' to add exercises') : template.name
              const Chevron = expanded ? ChevronUp : ChevronDown
              function open(index: number) {
                if (!template) return
                if (template.days[index]!.exercises.length) show({ template, index })
                else navigate('/templates/' + template.id + '/edit')
              }
              return (
                <article key={template.id} aria-busy={isTemplateLaunching || isTemplateDeleting || undefined} aria-describedby={feedbackDescription}>
                  <div className={featured ? 'pl-book pl-active' : 'pl-book'}>
                    <div className="pl-name">
                      {featured && <span>Active plan {!singleDay && <Chevron size={15}/>}</span>}
                      <h2><button aria-label={title} aria-expanded={singleDay ? undefined : expanded}
                        disabled={singleDay && !!launchingTemplateId}
                        aria-busy={singleDay && isTemplateLaunching || undefined}
                        onClick={() => singleDay ? open(0) : featured ? fold(!folded) : setExpandedTemplateId(expanded ? null : template.id)}>
                        {template.name}{!featured && !singleDay && <Chevron size={15}/>}</button></h2>
                      <small>{isTemplateLaunching && singleDay ? 'Starting…' : planCounts(template)}</small>
                    </div>
                    <button className="pl-more" aria-label={'More actions for plan ' + template.name} disabled={!!deleteOperation}
                      aria-haspopup="dialog" onClick={() => setMoreTarget(template)}><Ellipsis size={21}/></button>
                  </div>
                  {templateLaunchOperation?.status === 'error' && (
                    <div className="planner-template-feedback">
                      <ActionFeedback
                        id={launchErrorId}
                        status="error"
                        message={templateLaunchOperation.errorMessage ?? 'Could not start the plan.'}
                        onRetry={() => { void retryTemplateLaunch() }}
                        onDismiss={dismissTemplateLaunchError}
                      />
                    </div>
                  )}

                  {templateDeleteOperation && (
                    <div className="planner-template-feedback">
                      <ActionFeedback
                        id={deleteFeedbackId}
                        status={templateDeleteOperation.status}
                        message={templateDeleteOperation.status === 'pending'
                          ? 'Deleting plan…'
                          : 'Could not delete the plan.'}
                        onRetry={templateDeleteOperation.status === 'error' ? retryTemplateDelete : undefined}
                        onDismiss={templateDeleteOperation.status === 'error'
                          ? () => setDeleteOperation(null)
                          : undefined}
                      />
                    </div>
                  )}

                  {!singleDay && expanded && template.days.map((d,i) => {
                    const pending = isLaunchingControl('templates:' + template.id + ':detail:' + i)
                    return <button key={d.id ?? i} className="pl-day" data-testid={'template-day-detail-' + template.id + '-' + i}
                      disabled={!!launchingTemplateId} aria-busy={pending || undefined} aria-describedby={feedbackDescription}
                      aria-label={'Open ' + d.name + ' in ' + template.name} onClick={() => open(i)}>
                      <span><b>{d.name}</b>{featured && target?.dayIndex === i && <em>Today</em>}
                        <small>{dayCounts(d.exercises.length, d.exercises.reduce((n,r) => n+r.sets,0))}</small></span>
                      <span>{pending ? 'Starting…' : d.exercises.length ? <>{dayMinutes(d.exercises, exercises)} <small>min</small></> : 'Edit'}</span>
                      <ChevronRight size={16}/>
                    </button>
                  })}
                </article>
              )
            })}
          </div>
        )}
        </AnimatePresence>
      </div>
      <AnimatePresence>
        {creating && <BottomSheet key="new" title="New plan" onClose={() => create(false)}>
          <button className="bottom-sheet-row pl-option" onClick={() => navigate('/templates/new')}>Start from scratch <ChevronRight size={17}/></button>
          <button className="bottom-sheet-row pl-option" onClick={() => navigate('/chat?mode=plan')}>Build with Coach <ChevronRight size={17}/></button>
          <button className="bottom-sheet-row pl-option" onClick={() => { create(false); setPasting(true) }}>Paste a plan <ChevronRight size={17}/></button>
          {!templates.some(t => t.name === STARTER.name) && <button className="bottom-sheet-row pl-option" disabled={starter.saving} onClick={() => { create(false); void starter.create() }}>
            {starter.saving ? 'Adding…' : 'Use the starter plan · ' + STARTER.name}</button>}
        </BottomSheet>}
        {preview && day && <BottomSheet key="day" title={planDayName(preview.template, preview.index)} onClose={() => show(null)}>
          <p className="pl-sub">{preview.template.days.length > 1 && preview.template.name + ' · '}{dayMinutes(day.exercises,exercises)} min</p>
          {day.exercises.map((r,i) => <div key={i} className="pl-lift"><b>{r.name}</b><span>{r.sets} × {r.targetReps}</span><span>{planWeight(r.targetWeight,units)}</span></div>)}
          <button className="today-primary pl-today" onClick={() => {
            if (!user) return
            setActivePlan(user.uid,selectDay(preview.template,preview.index,profile?.activePlan))
            navigate('/dashboard')
          }}>Open Today</button>
          <button className="pl-start" disabled={!!launchingTemplateId} onClick={() => {
            show(null)
            void requestTemplateLaunch(preview.template,preview.index,'templates:' + preview.template.id + ':detail:' + preview.index)
          }}>Start workout</button>
        </BottomSheet>}
      </AnimatePresence>
      <AnimatePresence>
        {moreTarget && (
          <BottomSheet key="plan-more" title={moreTarget.name} onClose={() => setMoreTarget(null)}>
            <button className="bottom-sheet-row pl-option" onClick={() => navigate('/templates/' + moreTarget.id + '/edit')}>Edit plan <Pencil size={16}/></button>
            <button
              type="button"
              className="bottom-sheet-row pl-option"
              onClick={() => { const target = moreTarget; setMoreTarget(null); void sharePlan(target, profile?.units ?? 'kg') }}
            >
              <span>Share plan</span>
              <Share2 size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bottom-sheet-row pl-option"
              data-quiet
              aria-label={`Delete plan ${moreTarget.name}`}
              disabled={deleteOperation !== null}
              onClick={() => { const target = moreTarget; setMoreTarget(null); requestTemplateDelete(target) }}
            >
              <span>Delete plan</span>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </BottomSheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pasting && <PastePlanSheet key="paste-plan" onClose={() => setPasting(false)} />}
      </AnimatePresence>

      {deleteTarget && (
        <ConfirmDialog
          title="Delete plan?"
          message={`“${deleteTarget.name}” will be deleted. This cannot be undone.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={handleDeleteConfirmed}
          onCancel={() => setDeleteTarget(null)}
          danger
        />
      )}

      <TemplateLaunchConfirmDialog
        open={pendingLaunch !== null}
        onConfirm={() => { void confirmTemplateLaunch() }}
        onCancel={cancelTemplateLaunch}
      />
    </>
  )
}
