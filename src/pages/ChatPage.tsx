import { useCallback, useEffect, useId, useRef, useState } from 'react'
import type * as React from 'react'
import { ArrowUpRight, Info, ChevronDown, Check, Square, ArrowUp, ChevronRight, Ellipsis, KeyRound, LoaderCircle, RotateCcw } from 'lucide-react'
import { AnimatePresence } from 'framer-motion'
import CoachPreview from '../components/CoachPreview'
import AiKeyPanel from '../components/AiKeyPanel'
import SectionLine from '../components/SectionLine'
import BottomSheet from '../components/BottomSheet'
import ChatMarkdown from '../components/ChatMarkdown'
import { Button } from '../components/ui'
import { getOpenRouterApiKey, hasOpenRouterApiKey } from '../lib/aiKeyStorage'
import { prompts, levels, equipmentOptions, privacyCopy, planPrivacy } from '../shared/coachPreview'
import {
  AiApiError,
  fetchCoachQuota,
  generateTrainingPlan,
  streamChatReply,
  type CoachQuota,
  type AiContextSource,
  type ChatMessage,
  type GeneratedTrainingPlan,
} from '../lib/chatService'
import { useAuthStore } from '../store/authStore'
import { useProfileStore } from '../store/profileStore'
import { getRecentWorkouts, type WorkoutSummary } from '../lib/workoutService'
import { coachRead } from '../shared/lastWorkoutRead'
import { COACH_PLAN_COST, nextUtcMidnight, resetTimeLabel, type CoachQuotaUsage } from '../shared/coachQuota'

const UNAVAILABLE_MESSAGE = 'Coach is not available right now. You can still use your own OpenRouter key.'

interface CoachLimit {
  code: 'daily-limit' | 'daily-limit-all'
  resetAt: string
}

function coachLimitOf(error: unknown): CoachLimit | null {
  if (!(error instanceof AiApiError) || !error.resetAt) return null
  return error.code === 'daily-limit' || error.code === 'daily-limit-all' ? { code: error.code, resetAt: error.resetAt } : null
}

function coachLimitMessage({ code, resetAt }: CoachLimit): string {
  return code === 'daily-limit'
    ? `Today's Coach limit is used up. It resets at ${resetTimeLabel(resetAt)}.`
    : `Coach has reached today's limit for everyone. It resets at ${resetTimeLabel(resetAt)}.`
}

const DEMO_EMAIL = 'demo@ironlog.app'

const DEMO_CHAT_MESSAGES: ChatMessage[] = [
  {
    id: 'demo-msg-1',
    role: 'user',
    content: 'Analyze my last week of training.',
  },
  {
    id: 'demo-msg-2',
    role: 'assistant',
    content: `You completed **3 full sessions** this week (Upper A, Lower A, Upper B) — a solid training week.

**Highlights:**
- **Bench Press**: 72.5 kg × 8, 8, 7, 6 — a new working-set PR
- **Squat**: 100 kg × 6, 6, 5, 5 — your first three-digit weight
- **OHP**: 50 kg × 6, 5, 5 — steady progress

**Readiness** over the last 7 days: sleep averaged 4/5, soreness 2/5. You look ready to progress.

**For tomorrow (Lower B):**
- Deadlift **122.5 kg** for your top set, with careful attention to technique
- Keep Bulgarian Split Squats unchanged
- Maintain your core volume — it has dropped recently.`,
  },
  {
    id: 'demo-msg-3',
    role: 'user',
    content: 'What about my OHP plateau? I have been stuck at 50 kg for two weeks.',
  },
  {
    id: 'demo-msg-4',
    role: 'assistant',
    content: `An OHP plateau around 45–55 kg is common. A few factors may contribute:

1. **Limited accessory work** for rear delts and triceps
2. **Lockout strength** — more overhead volume may help
3. **Recovery** — OHP can be sensitive to poor sleep

**A 3-week plan:**
- **Week 1 (deload)**: OHP 42.5 kg 3×8 with controlled reps
- **Week 2 (intensity)**: OHP 47.5 kg 5×3 + **Face Pull 4×15** after each upper body session
- **Week 3 (PR attempt)**: 3 warm-up sets → 52.5 kg × 3–5

Add **Seated DB Press 3×10** after OHP for accessory volume. Adjust if recovery or comfort suffers.

Check back after a week and let me know how it goes.`,
  },
]

const CONTEXT_SOURCE_LABELS: Record<AiContextSource, string> = {
  profile: 'profile',
  readiness: 'readiness',
  workouts: 'workouts',
  records: 'records',
}
const contextList = new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' })

type AiWorkspaceTab = 'chat' | 'plan'

interface PlanErrorState {
  message: string
  field: 'goal' | null
}

type ChatGenerationState =
  | { status: 'idle' }
  | { status: 'streaming'; questionId: string }
  | { status: 'interrupted'; questionId: string }
  | { status: 'failed'; questionId: string; message: string }

type ChatCancelReason = 'reset' | 'mode-change' | 'unmount' | 'superseded'

interface ActiveChatGeneration {
  generationId: string
  questionId: string
  controller: AbortController
  cancelReason: ChatCancelReason | null
}

function SectionError({ message, id }: { message: string; id?: string }) {
  return (
    <div
      id={id}
      role="alert"
      className="rounded-[var(--radius-lg)] border px-4 py-3 text-sm"
      style={{
        background: 'var(--danger-soft)',
        borderColor: 'var(--danger-soft-strong)',
        color: 'var(--danger)',
      }}
    >
      {message}
    </div>
  )
}

function ContextAvailabilityNotice({
  subject,
  unavailableSources,
}: {
  subject: 'Response' | 'Plan'
  unavailableSources: AiContextSource[]
}) {
  if (unavailableSources.length === 0) return null
  const labels = unavailableSources.map((source) => CONTEXT_SOURCE_LABELS[source])
  return (
    <div className="coach-generation-feedback" role="status">
      {subject} was created with some data unavailable: {contextList.format(labels)}.
    </div>
  )
}

export default function ChatPage() {
  const { user } = useAuthStore()
  return <Workspace key={user?.uid} />
}

function Workspace() {
  const { user, loading } = useAuthStore()
  const units = useProfileStore((state) => state.profile?.units) ?? 'kg'
  const [recent, setRecent] = useState<WorkoutSummary[]>([])
  const [chosen, choose] = useState(0)
  const [sheet, show] = useState<'privacy' | 'workouts' | 'experience' | 'equipment' | 'cost' | null>(null)
  const coachUid = user?.uid

  useEffect(() => {
    if (!coachUid) return
    let live = true
    getRecentWorkouts(coachUid, 12)
      .then(workouts => { if (live) setRecent(workouts) })
      .catch(() => {})
    return () => { live = false }
  }, [coachUid])

  const read = coachRead(recent, chosen, units)
  const keyOwnerUid = !loading && !user?.isAnonymous ? user?.uid ?? null : null
  const isDemoUser = user?.email === DEMO_EMAIL
  const [activeTab, setActiveTab] = useState<AiWorkspaceTab>(() => new URLSearchParams(window.location.search).get('mode') === 'plan' ? 'plan' : 'chat')
  // Leaving Coach or the plan tab stops generation, so nobody pays for an answer nobody reads.
  const planAbort = useRef<AbortController | null>(null)
  useEffect(() => () => planAbort.current?.abort(), [])

  const [keyConfiguration, setKeyConfiguration] = useState(() => ({
    uid: keyOwnerUid,
    configured: hasOpenRouterApiKey(),
  }))
  const configured = keyOwnerUid !== null && (keyConfiguration.uid === keyOwnerUid
    ? keyConfiguration.configured
    : hasOpenRouterApiKey())
  const setConfigured = useCallback((nextConfigured: boolean) => {
    setKeyConfiguration({ uid: keyOwnerUid, configured: nextConfigured })
  }, [keyOwnerUid])
  const [showConfigPanel, setShowConfigPanel] = useState(false)
  // The shared-key allowance belongs to the signed-in account; a stale one from another account is ignored.
  const [quotaState, setQuotaState] = useState<(CoachQuota & { uid: string }) | null>(null)
  const quota = quotaState && quotaState.uid === keyOwnerUid ? quotaState : null
  // The person's limit follows the server's counter; only the shared daily total, which no counter shows, is kept here.
  const [limitAll, setLimitAll] = useState<{ uid: string | null; resetAt: string } | null>(null)
  const quotaLimit: CoachLimit | null = quota && quota.used >= quota.limit ? { code: 'daily-limit', resetAt: quota.resetAt } : null
  const limit = configured ? null
    : (limitAll && limitAll.uid === keyOwnerUid ? { code: 'daily-limit-all' as const, resetAt: limitAll.resetAt } : null) ?? quotaLimit
  // Without the allowance there is no telling whether the server has a key; a failed read assumes it does.
  const [quotaFailedUid, setQuotaFailedUid] = useState<string | null>(null)
  const sharedOff = !configured && quota?.shared === false
  const sharedReady = quota ? quota.shared : quotaFailedUid !== null && quotaFailedUid === keyOwnerUid
  const ready = keyOwnerUid !== null && (configured || sharedReady)
  const remaining = quota ? Math.max(0, quota.limit - quota.used) : null
  const planBlocked = !configured && (limit !== null || (remaining !== null && remaining < COACH_PLAN_COST))
  const quotaOwner = useRef(keyOwnerUid)
  quotaOwner.current = keyOwnerUid
  const refreshQuota = useCallback(() => {
    const uid = keyOwnerUid
    if (!uid) return
    fetchCoachQuota()
      .then((next) => { if (quotaOwner.current === uid) setQuotaState({ ...next, uid }) })
      .catch(() => { if (quotaOwner.current === uid) setQuotaFailedUid(uid) })
  }, [keyOwnerUid])
  useEffect(() => { refreshQuota() }, [refreshQuota])
  // A spent allowance lifts itself at the reset time, also in a tab left open overnight.
  const limitResetAt = limit?.resetAt
  useEffect(() => {
    if (!limitResetAt) return
    const timer = window.setTimeout(() => { setLimitAll(null); refreshQuota() }, Math.max(0, Date.parse(limitResetAt) - Date.now()) + 1_000)
    return () => window.clearTimeout(timer)
  }, [limitResetAt, refreshQuota])
  const noteUsage = useCallback((usage: CoachQuotaUsage) => {
    setQuotaState((current) => {
      if (current && current.uid === keyOwnerUid) return { ...current, ...usage }
      return keyOwnerUid ? { ...usage, uid: keyOwnerUid, resetAt: nextUtcMidnight(Date.now()), shared: true } : current
    })
  }, [keyOwnerUid])
  // After a failure or an abort only the server knows what was spent.
  function afterSharedFailure(error: unknown) {
    if (configured) return
    const reached = coachLimitOf(error)
    if (reached?.code === 'daily-limit-all') setLimitAll({ uid: keyOwnerUid, resetAt: reached.resetAt })
    refreshQuota()
  }
  // Closing the key panel brings focus back to the button that opened it: the gate's, or ⋯ when it came from the menu.
  const keyGateAction = useRef<HTMLDivElement>(null)
  const moreButton = useRef<HTMLButtonElement>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const keyPanelWasOpen = useRef(false)
  useEffect(() => {
    if (!showConfigPanel && keyPanelWasOpen.current) (keyGateAction.current?.querySelector('button') ?? moreButton.current)?.focus()
    keyPanelWasOpen.current = showConfigPanel
  }, [showConfigPanel])
  const [messages, setMessages] = useState<ChatMessage[]>(() => (isDemoUser ? DEMO_CHAT_MESSAGES : []))
  const demoSeededRef = useRef(isDemoUser)
  const [input, setInput] = useState('')
  const [streamText, setStreamText] = useState('')
  const [streamUnavailableSources, setStreamUnavailableSources] = useState<AiContextSource[]>([])
  const [generationState, setGenerationState] = useState<ChatGenerationState>({ status: 'idle' })
  const activeGenerationRef = useRef<ActiveChatGeneration | null>(null)
  const [error, setError] = useState('')

  const [planGoal, setPlanGoal] = useState('')
  const [planDays, setPlanDays] = useState(3)
  const [planExperience, setPlanExperience] = useState('intermediate')
  const [planFocus, setPlanFocus] = useState('')
  const [planNotes, setPlanNotes] = useState('')
  const [planEquipment, setPlanEquipment] = useState<string[]>(['barbell', 'dumbbell', 'bodyweight'])
  const [planPreview, setPlanPreview] = useState<GeneratedTrainingPlan | null>(null)
  const [planUnavailableSources, setPlanUnavailableSources] = useState<AiContextSource[]>([])
  const [planError, setPlanError] = useState<PlanErrorState | null>(null)
  const planGoalRef = useRef<HTMLInputElement>(null)
  const planGoalId = useId()
  const planErrorId = useId()
  const keyPanelId = useId()
  const [generatingPlan, setGeneratingPlan] = useState(false)
  const [savingPlan, setSavingPlan] = useState(false)
  const chatContainerRef = useRef<HTMLDivElement | null>(null)
  const shouldStickToBottomRef = useRef(true)

  const sending = generationState.status === 'streaming'
  const hasConversation = messages.length > 0 || streamText.length > 0
  const experienceLabel = levels.find(([key]) => key === planExperience)?.[1]
  useEffect(() => {
    const viewport = window.visualViewport
    let frame = 0
    function revealField() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const input = document.activeElement
        if (!input?.matches('.cp-brief input, .cp-brief textarea, .cp-steppers input')) return
        const rect = input.getBoundingClientRect()
        const top = (viewport?.offsetTop ?? 0) + 72
        const bottom = top - 72 + (viewport?.height ?? window.innerHeight) - (input.closest('.cp-brief') ? 120 : 85)
        if (rect.bottom > bottom || rect.top < top) input.scrollIntoView?.({ block: 'center', behavior: 'instant' })
      })
    }
    window.addEventListener('focusin', revealField)
    window.addEventListener('resize', revealField)
    viewport?.addEventListener('resize', revealField)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('focusin', revealField)
      window.removeEventListener('resize', revealField)
      viewport?.removeEventListener('resize', revealField)
    }
  }, [])

  function stopPlan() {
    if (!planAbort.current) return
    planAbort.current.abort()
    setPlanError({ message: 'Generation stopped.', field: null })
  }

  useEffect(() => {
    function hide() {
      if (!document.hidden) return
      if (activeGenerationRef.current) cancelActiveGeneration('mode-change')
      stopPlan()
    }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])

  function cancelActiveGeneration(reason: ChatCancelReason, updateUi = true) {
    const active = activeGenerationRef.current
    activeGenerationRef.current = null

    if (active) {
      active.cancelReason = reason
      active.controller.abort(reason)
    }

    if (!updateUi) return

    setStreamText('')
    setStreamUnavailableSources([])
    if (reason === 'mode-change' && active) {
      setGenerationState({ status: 'interrupted', questionId: active.questionId })
      return
    }
    setGenerationState({ status: 'idle' })
  }

  function clearActiveGeneration(generationId: string) {
    if (activeGenerationRef.current?.generationId !== generationId) return
    activeGenerationRef.current = null
  }

  // The user's own key, or '' for the shared server key; null when Coach cannot be used now.
  function getChatActionApiKey(): string | null {
    const apiKey = getOpenRouterApiKey()
    if (configured && apiKey) return apiKey
    if (configured) setConfigured(false)
    if (!sharedReady) {
      cancelActiveGeneration('superseded')
      setError(UNAVAILABLE_MESSAGE)
      return null
    }
    if (limit) {
      setError(coachLimitMessage(limit))
      return null
    }
    return ''
  }

  useEffect(() => {
    if (!isDemoUser || demoSeededRef.current) return
    demoSeededRef.current = true
    setMessages(DEMO_CHAT_MESSAGES)
  }, [isDemoUser])

  // The conversation scrolls with the page; a reader who scrolled up to reread stays where they are.
  useEffect(() => {
    const onScroll = () => {
      const page = document.documentElement
      shouldStickToBottomRef.current = page.scrollHeight - page.scrollTop - page.clientHeight < 96
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Scroll only by what the docked composer hides, so a short exchange leaves the header in place.
  useEffect(() => {
    const list = chatContainerRef.current
    if (!list || !shouldStickToBottomRef.current) return
    const composerTop = document.querySelector('.coach-composer')?.getBoundingClientRect().top ?? window.innerHeight
    const hidden = list.getBoundingClientRect().bottom - composerTop + 24
    if (hidden > 0) window.scrollBy({ top: hidden })
  }, [messages, streamText])

  useEffect(() => () => {
    const active = activeGenerationRef.current
    activeGenerationRef.current = null
    if (active) {
      active.cancelReason = 'unmount'
      active.controller.abort('unmount')
    }
  }, [])

  async function runChatGeneration(requestMessages: ChatMessage[], questionId: string, apiKey: string) {
    cancelActiveGeneration('superseded', false)

    const generationId = crypto.randomUUID()
    const controller = new AbortController()
    activeGenerationRef.current = {
      generationId,
      questionId,
      controller,
      cancelReason: null,
    }

    setGenerationState({ status: 'streaming', questionId })
    setError('')
    setStreamText('')
    setStreamUnavailableSources([])

    let generationUnavailableSources: AiContextSource[] = []

    try {
      const reply = await streamChatReply({
        apiKey,
        messages: requestMessages.map(({ role, content }) => ({ role, content })),
        signal: controller.signal,
        onContext: (context) => {
          if (activeGenerationRef.current?.generationId !== generationId) return
          generationUnavailableSources = context.unavailableSources
          setStreamUnavailableSources(context.unavailableSources)
        },
        onChunk: (chunk) => {
          if (activeGenerationRef.current?.generationId !== generationId) return
          setStreamText((current) => current + chunk)
        },
        onQuota: noteUsage,
      })

      if (activeGenerationRef.current?.generationId !== generationId) return
      setMessages((current) => [
        ...current,
        {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: reply || 'Could not generate a response.',
          contextUnavailableSources: generationUnavailableSources,
        },
      ])
      setStreamText('')
      setStreamUnavailableSources([])
      setGenerationState({ status: 'idle' })
    } catch (nextError) {
      if (activeGenerationRef.current?.generationId !== generationId) return
      afterSharedFailure(nextError)
      if (controller.signal.aborted || (nextError instanceof Error && nextError.name === 'AbortError')) {
        setStreamText('')
        setStreamUnavailableSources([])
        setGenerationState({ status: 'interrupted', questionId })
        return
      }

      const reached = coachLimitOf(nextError)
      const message = reached
        ? coachLimitMessage(reached)
        : nextError instanceof Error ? nextError.message : 'Could not connect to AI Coach.'
      setStreamText('')
      setStreamUnavailableSources([])
      setGenerationState({ status: 'failed', questionId, message })
    } finally {
      clearActiveGeneration(generationId)
    }
  }

  async function handleSend(rawPrompt?: string) {
    const prompt = (rawPrompt ?? input).trim()
    if (!prompt || sending) return

    const apiKey = getChatActionApiKey()
    if (apiKey === null) return

    shouldStickToBottomRef.current = true
    const nextMessages: ChatMessage[] = [
      ...messages,
      {
        id: crypto.randomUUID(),
        role: 'user',
        content: prompt,
      },
    ]
    const questionId = nextMessages[nextMessages.length - 1].id

    setMessages(nextMessages)
    setInput('')
    await runChatGeneration(nextMessages, questionId, apiKey)
  }

  function handleRetry() {
    if (generationState.status !== 'interrupted' && generationState.status !== 'failed') return
    const { questionId } = generationState
    if (!messages.some((message) => message.id === questionId && message.role === 'user')) return
    const apiKey = getChatActionApiKey()
    if (apiKey === null) return
    void runChatGeneration(messages, questionId, apiKey)
  }

  function handleModeChange(nextTab: AiWorkspaceTab) {
    if (activeTab === 'chat' && nextTab !== 'chat' && generationState.status === 'streaming') {
      cancelActiveGeneration('mode-change')
    }
    if (savingPlan || activeTab === nextTab) return
    if (activeTab === 'plan') stopPlan()
    setActiveTab(nextTab)
    document.documentElement.scrollTop = 0
  }

  function handleReset() {
    cancelActiveGeneration('reset')
    setMessages([])
    setStreamText('')
    setError('')
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void handleSend()
  }

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    void handleSend()
  }

  function toggleEquipment(value: string) {
    setPlanEquipment((current) => (
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value]
    ))
  }

  async function handleGeneratePlan() {
    if (planAbort.current || sending || planPreview) return
    const ownKey = getOpenRouterApiKey()
    if (configured && !ownKey) setConfigured(false)
    const apiKey = configured && ownKey ? ownKey : ''
    if (!apiKey && (!sharedReady || planBlocked)) {
      setPlanError({ message: !sharedReady ? UNAVAILABLE_MESSAGE : limit ? coachLimitMessage(limit) : `A plan uses ${COACH_PLAN_COST} of today's Coach messages.`, field: null })
      return
    }

    if (planGoal.trim().length < 2) {
      setPlanError({ message: 'Enter a plan goal before starting the generator.', field: 'goal' })
      planGoalRef.current?.focus()
      return
    }

    setPlanError(null)
    setPlanPreview(null)
    setPlanUnavailableSources([])
    setGeneratingPlan(true)
    const controller = new AbortController()
    planAbort.current = controller

    try {
      const { plan, context, quota: usage } = await generateTrainingPlan({
        signal: controller.signal,
        apiKey,
        request: {
          goal: planGoal,
          daysPerWeek: planDays,
          experience: planExperience,
          equipment: planEquipment,
          focus: planFocus,
          notes: planNotes,
        },
      })

      if (controller.signal.aborted) { afterSharedFailure(null); return }
      if (usage) noteUsage(usage)
      document.documentElement.scrollTop = 0
      setPlanPreview(plan)
      setPlanUnavailableSources(context.unavailableSources)
    } catch (nextError) {
      afterSharedFailure(nextError)
      if (controller.signal.aborted) return
      const reached = coachLimitOf(nextError)
      const message = reached ? coachLimitMessage(reached) : nextError instanceof Error ? nextError.message : 'Could not generate a plan.'
      setPlanError({ message, field: null })
      setPlanPreview(null)
      setPlanUnavailableSources([])
    } finally {
      if (planAbort.current === controller) {
        planAbort.current = null
        setGeneratingPlan(false)
      }
    }
  }

  const handleGateConfiguredChange = useCallback((nextConfigured: boolean) => {
    setConfigured(nextConfigured)
    if (nextConfigured) {
      setError('')
      setPlanError(null)
      setShowConfigPanel(false)
      return
    }
    setShowConfigPanel(hasOpenRouterApiKey())
  }, [setConfigured])

  const handleRailConfiguredChange = useCallback((nextConfigured: boolean) => {
    setConfigured(nextConfigured)
    if (nextConfigured) setError('')
    if (!nextConfigured) {
      setShowConfigPanel(false)
    }
  }, [setConfigured])

  return (
    <>
      <section className="coach-header">
        <div className="coach-header-actions">
        <section className="coach-mode-switch" role="group" aria-label="AI Coach mode">
            {[
              {
                key: 'chat' as const,
                title: 'Chat',
                desc: 'Discuss your last session or next workout.',
              },
              {
                key: 'plan' as const,
                title: 'New plan',
                desc: 'Build a plan and save it in the app.',
              },
            ].map((tab) => {
              const active = activeTab === tab.key

              return (
                <button
                  key={tab.key}
                  type="button"
                  disabled={savingPlan}
                  aria-pressed={active}
                  onClick={() => handleModeChange(tab.key)}
                  className="coach-mode-button"
                  data-active={active}
                >
                  <strong>{tab.title}</strong>
                  <span>{tab.desc}</span>
                  {active && <SectionLine id="coach" />}
                </button>
              )
            })}
        </section>
          <button
            type="button"
            ref={moreButton}
            className="coach-more"
            aria-label="More Coach options"
            aria-haspopup="dialog"
            onClick={() => setMoreOpen(true)}
          >
            <Ellipsis size={20} aria-hidden="true" />
          </button>
        </div>
      </section>

      <AnimatePresence>
        {moreOpen && (
          <BottomSheet key="coach-more" title="Coach" onClose={() => setMoreOpen(false)}>
            {activeTab === 'chat' && hasConversation && (
              <button type="button" className="bottom-sheet-row" onClick={() => { setMoreOpen(false); handleReset() }}>
                <span>Reset conversation</span>
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            )}
            {!configured && !showConfigPanel && (
              <button type="button" className="bottom-sheet-row" onClick={() => { setMoreOpen(false); setShowConfigPanel(true) }}>
                <span>Use your own OpenRouter key</span>
                <KeyRound size={16} aria-hidden="true" />
              </button>
            )}
            <a href="/privacy" className="bottom-sheet-row">
              <span>Privacy policy</span>
              <ChevronRight size={16} aria-hidden="true" />
            </a>
          </BottomSheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {sheet && <BottomSheet title={{ privacy: 'Data shared with AI', workouts: 'Recent workouts', experience: 'Experience', equipment: 'Equipment', cost: 'New plan' }[sheet]} onClose={() => show(null)}>
          {sheet === 'privacy' && <><p>{privacyCopy}</p><a className="bottom-sheet-row" href="/privacy">Privacy policy <ArrowUpRight size={16}/></a></>}
          {sheet === 'cost' && <><p>{planPrivacy}</p><a className="bottom-sheet-row" href="/privacy">Privacy policy <ArrowUpRight size={16}/></a></>}
          {sheet === 'workouts' && recent.map((workout, i) => {
            const item = coachRead(recent, i, units)!
            return <button key={workout.id} className="bottom-sheet-row" aria-pressed={i===chosen} onClick={() => { choose(i); show(null) }}>{item.title} · {item.date} · {new Date(workout.startedAt).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}{chosen === i && <Check size={18}/>}</button>
          })}
          {sheet === 'experience' && levels.map(([value,label]) => <button key={value} className="bottom-sheet-row" aria-pressed={planExperience === value} onClick={() => { setPlanExperience(value); show(null) }}>{label}{planExperience === value && <Check size={18}/>}</button>)}
          {sheet === 'equipment' && <>{equipmentOptions.map(([value,label]) => <button key={value} className="bottom-sheet-row" aria-pressed={planEquipment.includes(value)} onClick={() => toggleEquipment(value)}>{label}{planEquipment.includes(value) && <Check size={18}/>}</button>)}<button className="cp-primary" onClick={() => show(null)}>Done</button></>}
        </BottomSheet>}
      </AnimatePresence>
      <div className="ai-workspace coach-workspace">
        {!planPreview || activeTab === 'chat' ? <header className="cp-art" data-brief={activeTab === 'plan'}><h1>{activeTab === 'chat' ? 'Coach' : 'Workout brief'}</h1></header> : null}

        <div
          className="coach-workspace-grid"
          data-has-rail={configured}
        >
          <div className="coach-main-flow">
            {!configured && !showConfigPanel && sharedOff && (
              <>
                <section className="coach-key-gate">
                  <div>
                    <strong>Ask Coach about your training</strong>
                    <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
                      {sharedOff
                        ? 'Coach is not available right now. You can use it with your own OpenRouter key, kept on this device.'
                        : <>To answer, Coach sends your question, profile, check-ins, workouts and records to OpenRouter and the AI model provider. <a href="/privacy" className="underline underline-offset-2">Privacy policy</a></>}
                    </p>
                  </div>
                  <div className="mt-4" ref={keyGateAction}>
                    <Button
                      type="button"
                      variant={sharedOff ? 'primary' : 'ghost'}
                      aria-expanded={showConfigPanel}
                      aria-controls={keyPanelId}
                      onClick={() => setShowConfigPanel((current) => !current)}
                    >
                      Use your own OpenRouter key
                    </Button>
                  </div>
                </section>
              </>
            )}

            {!configured && showConfigPanel && (
              <>
                <AiKeyPanel
                  id={keyPanelId}
                  onConfiguredChange={handleGateConfiguredChange}
                  onExpand={() => setShowConfigPanel(true)}
                  onCollapse={() => setShowConfigPanel(false)}
                  focusKeyOnOpen
                />
              </>
            )}

            {read && activeTab === 'chat' && !hasConversation && ready && (
              <section className="coach-read">
                <button onClick={() => show('workouts')}><b>{read.title}</b> · {read.date} <ChevronDown size={16}/></button>
                <p>{read.changes.length ? <>You lifted {read.changes.map((item, i) => <span key={i}>{i ? ' and ' : ''}<b>{item.change}</b> on {item.name}</span>)}.</> : <><b>{read.summary.title}</b><br/>{read.summary.body}</>}</p>
                <button disabled={!!limit} onClick={() => void handleSend(read.question)}>{read.changes.length ? 'Ask about these changes' : 'Ask about this workout'} <ArrowUpRight size={16}/></button>
              </section>
            )}

            {activeTab === 'chat' ? (
              <>
                <section className="coach-chat-panel">
                  <div
                    className={`coach-thread ${messages.length === 0 && !streamText ? 'coach-thread--empty' : ''}`}
                    role="region"
                    aria-label="Chat with AI Coach"
                    aria-busy={sending}
                  >
                    {messages.length === 0 && !streamText ? (
                      <div className="coach-empty-thread">
                        {!read && <p>{ready ? 'Ask a question or choose a shortcut.' : 'No conversation history'}</p>}
                        {ready && (
                          <div className="coach-empty-prompts">
                            {prompts.map((prompt) => (
                              <button
                                key={prompt}
                                type="button"
                                onClick={() => void handleSend(prompt)}
                                disabled={sending || limit !== null}
                                className="coach-prompt-button"
                                aria-label={prompt}
                              >
                                {prompt}
                                <ArrowUpRight size={16} aria-hidden="true" />
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div
                        ref={chatContainerRef}
                        className="coach-thread-scroll"
                        role="log"
                        aria-live={sending ? 'off' : 'polite'}
                        aria-relevant="additions"
                      >
                        <div className="coach-message-list">
                          {messages.map((message) => (
                            <div
                              key={message.id}
                              className="coach-message"
                              data-role={message.role}
                            >
                              <p className="sr-only">
                                {message.role === 'assistant' ? 'AI Coach' : 'You'}
                              </p>
                              <ChatMarkdown content={message.content} />
                              {message.role === 'assistant' && (
                                <ContextAvailabilityNotice
                                  subject="Response"
                                  unavailableSources={message.contextUnavailableSources ?? []}
                                />
                              )}
                            </div>
                          ))}

                          {sending && !streamText && (
                            <div className="coach-message" data-role="assistant">
                              <p className="sr-only">AI Coach</p>
                              <div className="flex items-center gap-3">
                                <div className="chat-typing-indicator" aria-hidden="true">
                                  <span className="chat-typing-dot" />
                                  <span className="chat-typing-dot" />
                                  <span className="chat-typing-dot" />
                                </div>
                                <span className="coach-thinking">Analyzing context...</span>
                              </div>
                              <ContextAvailabilityNotice
                                subject="Response"
                                unavailableSources={streamUnavailableSources}
                              />
                            </div>
                          )}

                          {streamText && (
                            <div className="coach-message" data-role="assistant">
                              <p className="sr-only">AI Coach</p>
                              <div className="flex items-end gap-1">
                                <div className="min-w-0 flex-1">
                                  <ChatMarkdown content={streamText} />
                                  <ContextAvailabilityNotice
                                    subject="Response"
                                    unavailableSources={streamUnavailableSources}
                                  />
                                </div>
                                <span className="chat-stream-cursor" aria-hidden="true" />
                              </div>
                            </div>
                          )}
                          <div />
                        </div>
                      </div>
                    )}
                  </div>

                  {generationState.status === 'interrupted' && (
                    <div className="coach-generation-feedback" role="status" aria-live="polite">
                      <span>Generation stopped.</span>
                      <button type="button" onClick={handleRetry}>Retry AI response</button>
                    </div>
                  )}

                  {generationState.status === 'failed' && (
                    <div className="coach-generation-feedback coach-generation-feedback--error" role="alert">
                      <span>{generationState.message}</span>
                      {limit === null && (
                        <button type="button" onClick={handleRetry}>Retry AI response</button>
                      )}
                    </div>
                  )}

                  {error && <SectionError message={error} />}

                  {ready && (
                    <form onSubmit={handleSubmit} className="coach-composer">
                      <div className="cp-meta">
                        <button type="button" onClick={() => show('privacy')}><Info size={16}/>Data shared with AI</button>
                        <span aria-live="polite">{configured ? 'Responses are billed to your OpenRouter API key.' : limit ? coachLimitMessage(limit) : remaining !== null ? `${remaining} of ${quota?.limit} left today` : ''}</span>
                      </div>
                      <div className="coach-composer-field">
                        <textarea
                          aria-label="Message AI Coach" maxLength={4000}
                          value={input}
                          onChange={(event) => {
                            setInput(event.target.value)
                            const el = event.target
                            el.style.height = 'auto'
                            el.style.height = `${Math.min(el.scrollHeight, 160)}px`
                          }}
                          onKeyDown={handleComposerKeyDown}
                          placeholder="Ask about your training"
                          disabled={sending || limit !== null}
                          rows={1}
                          className="coach-composer-input"
                        />
                        {sending ? <button type="button" className="coach-send" aria-label="Stop response" onClick={() => cancelActiveGeneration('mode-change')}><Square size={16}/></button>
                          : <button type="submit" aria-label="Send" disabled={!input.trim() || limit !== null} onPointerDown={event => event.preventDefault()} className="coach-send"><ArrowUp size={20}/></button>}
                      </div>
                    </form>
                  )}
                </section>
              </>
            ) : (
              !planPreview && <section className="cp-brief">
                <fieldset disabled={generatingPlan}>
                  <label htmlFor={planGoalId}>Goal <span>Required</span></label>
                  <input aria-label="Plan goal" id={planGoalId} ref={planGoalRef} value={planGoal} maxLength={400}
                    aria-invalid={planError?.field === 'goal' || undefined} aria-describedby={planError?.field === 'goal' ? planErrorId : undefined}
                    placeholder="e.g. Build full-body strength" onChange={event => { setPlanGoal(event.target.value); if (planError?.field === 'goal') setPlanError(null) }} />
                  {planError?.field === 'goal' && <p role="alert" id={planErrorId}>{planError.message}</p>}
                  <p>Days per week</p>
                  <div className="cp-intervals" role="group" aria-label="Training days per week">{[2,3,4,5,6].map(n => <button key={n} aria-pressed={planDays === n} onClick={() => setPlanDays(n)}>{n}</button>)}</div>
                  <button className="cp-select" onClick={() => show('experience')}>Experience <span>{experienceLabel}</span><ChevronDown size={16}/></button>
                  <button className="cp-select" onClick={() => show('equipment')}>Equipment <span>{equipmentOptions.filter(([v]) => planEquipment.includes(v)).map(([,label]) => label).join(', ') || 'None'}</span><ChevronDown size={16}/></button>
                  <p className="cp-optional">Optional</p>
                  <div className="cp-details">
                    <label>Focus<input value={planFocus} maxLength={160} onChange={e => setPlanFocus(e.target.value)} placeholder="Muscles or exercises"/></label>
                    <label>Notes<textarea value={planNotes} rows={1} maxLength={400} onChange={e => setPlanNotes(e.target.value)} placeholder="Time, preferences, limits"/></label>
                  </div>
                </fieldset>
                <div className="cp-dock cp-generate">
                  {planError && !planError.field && <SectionError id={planErrorId} message={planError.message}/>}
                  <div className="cp-meta">
                    <button onClick={() => show('cost')}>{configured ? 'Your OpenRouter key' : `Uses ${COACH_PLAN_COST} messages`} <Info size={15}/></button>
                    {!configured && <span>{limit ? coachLimitMessage(limit) : planBlocked ? `A plan uses ${COACH_PLAN_COST} of today's ${quota?.limit} Coach messages; ${remaining} left.` : remaining !== null ? `${remaining} available today` : ''}</span>}
                  </div>
                  {generatingPlan ? <button className="cp-primary" onClick={stopPlan}><LoaderCircle size={16} className="animate-spin"/> Stop generation</button> :
                    <button className="cp-primary" disabled={!ready || planBlocked} onClick={() => void handleGeneratePlan()}>Generate plan</button>}
                </div>
              </section>
            )}
            {planPreview && user && <div hidden={activeTab !== 'plan'}><CoachPreview initial={planPreview} uid={user.uid} units={units} onBusy={setSavingPlan}
              close={() => { setPlanPreview(null); setPlanUnavailableSources([]) }}
              context={<ContextAvailabilityNotice subject="Plan" unavailableSources={planUnavailableSources}/>}/></div>}
          </div>

          <div className="ai-side-rail coach-rail">
            {configured && (
              <AiKeyPanel
                onConfiguredChange={handleRailConfiguredChange}
                collapsed={!showConfigPanel}
                onExpand={() => setShowConfigPanel(true)}
                onCollapse={() => setShowConfigPanel(false)}
              />
            )}

          </div>
        </div>
      </div>
    </>
  )
}
