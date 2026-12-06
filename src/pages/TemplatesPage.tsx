import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { ChevronDown, ChevronRight, ChevronUp, ClipboardPaste, Ellipsis, Pencil, Plus, Share2, Trash2 } from 'lucide-react'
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

function countPlanExercises(template: { days: { exercises: unknown[] }[] }): number {
  return template.days.reduce((sum, day) => sum + day.exercises.length, 0)
}

interface TemplateDeleteOperation {
  target: WorkoutTemplate
  status: 'pending' | 'error'
}

function TemplatesLoadingSkeleton() {
  return (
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

  const shortPlanList = templates.length <= 2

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
      <div className="workbench-page plans-page">
        <section className="planner-header plans-header">
        <div className="plans-header-title">
          <h1>Plans</h1>
          {templates.length > 0 && (
            <div className="planner-mini-stats" aria-label="Plan summary">
              <span>
                {templates.length} {pluralize(templates.length, 'plan', 'plans')}
              </span>
            </div>
          )}
        </div>

        <div className="planner-header-actions">
          <motion.button
            type="button"
            onClick={() => setPasting(true)}
            className={!error && templates.length === 0 ? 'planner-primary-action' : 'plans-new'}
            whileTap={{ scale: 0.97 }}
          >
            <ClipboardPaste size={16} aria-hidden="true" />
            Paste a plan
          </motion.button>
          <motion.button
            type="button"
            onClick={() => navigate('/templates/new')}
            className="plans-new"
            whileTap={{ scale: 0.97 }}
          >
            <Plus size={16} aria-hidden="true" />
            New plan
          </motion.button>
        </div>
        </section>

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
          <div className="template-board planner-template-board">
            {templates.map((template, index) => {
              const expanded = expandedTemplateId === template.id
              const singleDay = template.days.length === 1
              const showStructure = shortPlanList || singleDay || expanded
              const structureId = `template-structure-${template.id}`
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
              return (
                <motion.article
                  key={template.id}
                  className="template-card planner-template-row"
                  aria-busy={isTemplateLaunching || isTemplateDeleting ? 'true' : undefined}
                  aria-describedby={feedbackDescription}
                  initial={{ opacity: 0, y: 16 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: index * 0.04, duration: 0.2 }}
                >
                  <div className="planner-template-main">
                    <div className="planner-template-title">
                      <h2>
                        {template.name}
                      </h2>
                      {!singleDay && (
                        <p>
                          {template.days.length} {pluralize(template.days.length, 'day', 'days')} · {countPlanExercises(template)} {pluralize(countPlanExercises(template), 'exercise', 'exercises')}
                        </p>
                      )}
                    </div>

                    <div className="planner-template-actions">
                      <button
                        type="button"
                        aria-label={`Edit plan ${template.name}`}
                        onClick={() => navigate(`/templates/${template.id}/edit`)}
                        className="planner-icon-action"
                      >
                        <Pencil size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label={`More actions for plan ${template.name}`}
                        aria-haspopup="dialog"
                        onClick={() => setMoreTarget(template)}
                        disabled={deleteOperation !== null}
                        aria-describedby={templateDeleteOperation?.status === 'error' ? deleteFeedbackId : undefined}
                        className="planner-icon-action"
                      >
                        <Ellipsis size={18} aria-hidden="true" />
                      </button>
                      {!shortPlanList && !singleDay && (
                        <button
                          type="button"
                          onClick={() => setExpandedTemplateId((current) => current === template.id ? null : template.id)}
                          className="planner-secondary-action planner-structure-toggle"
                          aria-expanded={expanded}
                          aria-controls={structureId}
                        >
                          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                          {expanded ? 'Collapse' : 'Structure'}
                        </button>
                      )}
                    </div>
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

                  <AnimatePresence initial={false}>
                    {showStructure && (
                      <motion.div
                        id={structureId}
                        className="planner-day-board"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.18 }}
                      >
                        {template.days.map((day, dayIndex) => {
                          const launchable = day.exercises.length > 0
                          const requestKey = `templates:${template.id}:detail:${dayIndex}`
                          // A one-day plan has one name, the plan's.
                          const single = template.days.length === 1
                          return (
                          <motion.div
                            key={`${template.id}-${dayIndex}`}
                            data-testid={`template-day-detail-${template.id}-${dayIndex}`}
                            className="planner-day-row"
                          >
                            <span className="planner-day-row-head">
                              <button
                                type="button"
                                className="planner-day-open"
                                aria-label={single ? `Open ${template.name}` : `Open ${day.name} in ${template.name}`}
                                onClick={() => navigate(`/templates/${template.id}/edit`)}
                              >
                                {!single && <strong className="planner-day-row-title">{day.name}</strong>}
                                <small>
                                  {launchable
                                    ? `${day.exercises.length} ${day.exercises.length === 1 ? 'exercise' : 'exercises'}`
                                    : 'No exercises'}
                                </small>
                              </button>

                              {launchable ? (
                                <button
                                  type="button"
                                  aria-label={single ? `Start ${template.name}` : `Start day ${day.name} from template ${template.name}`}
                                  aria-describedby={feedbackDescription}
                                  aria-busy={isLaunchingControl(requestKey) || undefined}
                                  onClick={() => void requestTemplateLaunch(template, dayIndex, requestKey)}
                                  disabled={launchingTemplateId !== null}
                                  className="planner-day-start"
                                >
                                  {isLaunchingControl(requestKey) ? 'Starting…' : 'Start'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  aria-label={single ? `Edit ${template.name} to add exercises` : `Edit ${template.name} to add exercises to ${day.name}`}
                                  className="planner-day-edit"
                                  onClick={() => navigate(`/templates/${template.id}/edit`)}
                                >
                                  Edit plan
                                </button>
                              )}
                            </span>

                          </motion.div>
                          )
                        })}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </motion.article>
              )
            })}
          </div>
        )}
        </AnimatePresence>

        <nav className="plans-links" aria-label="Plan tools">
          <Link to="/exercises">Exercises<ChevronRight size={16} aria-hidden="true" /></Link>
          <Link to="/chat">Generate a plan with Coach<ChevronRight size={16} aria-hidden="true" /></Link>
          {/* shortcut: plans carry no starter marker, so a plan with the starter's name counts as the starter; add a marker if plans get renamed copies */}
          {templates.length > 0 && !templates.some((template) => template.name === STARTER.name) && (
            <button type="button" onClick={() => { void starter.create() }} disabled={starter.saving}>
              {starter.saving ? 'Adding the starter plan…' : `Use the starter plan · ${STARTER.name}`}
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          )}
        </nav>
      </div>

      <AnimatePresence>
        {moreTarget && (
          <BottomSheet key="plan-more" title={moreTarget.name} onClose={() => setMoreTarget(null)}>
            <button
              type="button"
              className="bottom-sheet-row"
              onClick={() => { const target = moreTarget; setMoreTarget(null); void sharePlan(target, profile?.units ?? 'kg') }}
            >
              <span>Share plan</span>
              <Share2 size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="bottom-sheet-row"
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
