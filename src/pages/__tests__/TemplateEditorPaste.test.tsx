import { createElement, type ReactNode } from 'react'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import type { User } from 'firebase/auth'
import TemplateEditorPage from '../TemplateEditorPage'
import PastePlanSheet from '../../components/PastePlanSheet'
import FirstToday from '../../components/FirstToday'
import { useAuthStore } from '../../store/authStore'
import { importPlanText } from '../../shared/planImport'
import { claimLandingPlan, readLandingPlan, saveLandingPlan } from '../../lib/landingPlanStorage'

const mocks = vi.hoisted(() => ({
  createTemplate: vi.fn(),
  updateTemplate: vi.fn(),
  createUserExercise: vi.fn(),
}))

vi.mock('../../store/profileStore', () => {
  const state = { profile: { units: 'kg' } }
  return { useProfileStore: (select = (value: typeof state): unknown => value) => select(state) }
})
vi.mock('../../lib/userExercisesService', () => ({
  getUserExercises: async () => [],
  createUserExercise: mocks.createUserExercise,
}))
vi.mock('../../lib/templateService', () => ({
  createTemplate: mocks.createTemplate,
  getTemplate: vi.fn(),
  updateTemplate: mocks.updateTemplate,
}))
vi.mock('../../components/ExercisePicker', () => ({
  default: ({ open, title, suggestions = [], onSelect }: {
    open: boolean
    title?: string
    suggestions?: { exerciseId: string; exerciseSource: 'global' | 'user'; name: string }[]
    onSelect: (id: string, name: string, source: 'global' | 'user') => void
  }) => (open ? (
    <div role="dialog" aria-label={title}>
      {suggestions.map((item) => (
        <button key={item.exerciseId} type="button" onClick={() => onSelect(item.exerciseId, item.name, item.exerciseSource)}>{item.name}</button>
      ))}
    </div>
  ) : null),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }))
vi.mock('../../components/BottomSheet', () => ({
  default: ({ children }: { children:ReactNode }) => <div role="dialog">{children}</div>,
}))
vi.mock('framer-motion', () => ({
  useReducedMotion: () => true,
  useIsPresent: () => true,
  useMotionValue: () => ({ get: () => 0, set: () => undefined, jump: () => undefined, stop: () => undefined }),
  useTransform: () => undefined,
  AnimatePresence: ({ children }: { children?: ReactNode }) => <>{children}</>,
  motion: new Proxy({}, {
    get: (made: Record<string, unknown>, tag: string | symbol) => {
      if (typeof tag !== 'string') return undefined
      return made[tag] ??= ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => {
        for (const key of ['initial', 'animate', 'exit', 'transition', 'whileTap']) delete props[key]
        return createElement(tag, props, children)
      }
    },
  }),
}))

const PASTED = `Upper / Lower

Upper
Wyciskanie sztangi na ławce 4x8 60 kg
Biceps 3x12 14 kg
Out odwodziciel 3x15 55 kg

Lower
Przysiad 4x6 90kg
3x12118 kg`

function renderPasted(planText?: string) {
  const pasted = importPlanText(PASTED)
  const router = createMemoryRouter([
    { path: '/templates/new', element: <TemplateEditorPage /> },
    { path: '/templates', element: <p>Plans list</p> },
  ], { initialEntries: [{ pathname: '/templates/new', state: { pasted, planText, ownerUid: 'user-1' } }] })
  render(<RouterProvider router={router} />)
  return router
}

const signIn = (uid: string) => useAuthStore.setState({ user: { uid } as User })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  signIn('user-1')
})

describe('TemplateEditorPage with a pasted plan', () => {
  it('reviews a paste from Plans and restores the original text on back', async () => {
    renderPasted(PASTED)
    fireEvent.click(await screen.findByRole('button', { name: 'Plan text' }))
    expect(screen.getByRole('textbox')).toHaveValue(PASTED)
    expect(screen.getByRole('button', { name: 'Plans' })).toBeInTheDocument()
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: 'Plank 3x45s' } })
    expect(screen.getByRole('status')).toHaveTextContent(/time and distance/i)
    expect(screen.getByRole('button', { name: 'Review plan' })).toBeDisabled()
    fireEvent.change(input, { target: { value: 'Plank 3x45s\nSquat 4x5' } })
    expect(screen.getByRole('status')).toHaveTextContent('1 skipped')
    expect(screen.getByRole('button', { name: 'Review plan' })).toBeEnabled()
  })

  beforeEach(() => {
    mocks.createTemplate.mockReset()
    mocks.createTemplate.mockResolvedValue(undefined)
    mocks.createUserExercise.mockReset()
    mocks.createUserExercise.mockImplementation(async (_uid: string, input: { name: string }) => ({
      id: 'own-1', name: input.name, category: 'legs', equipment: 'machine', muscles: [],
    }))
  })

  it('adds a custom exercise to an empty day without submitting the plan', async () => {
    const router = createMemoryRouter([
      { path:'/templates/new', element:<TemplateEditorPage/> },
      { path:'/templates', element:<p>Plans list</p> },
    ], { initialEntries:['/templates/new'] })
    render(<RouterProvider router={router}/>)
    fireEvent.change(await screen.findByRole('textbox', { name:'Name' }), { target:{ value:'Strength' } })
    fireEvent.click(screen.getByRole('button', { name:'Add Squat' }))
    fireEvent.click(screen.getByRole('button', { name:'Add day' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name:'Add day' }))
    fireEvent.change(screen.getByLabelText('Search exercises'), { target:{ value:'Banded custom' } })
    fireEvent.click(await screen.findByRole('button', { name:/Create “Banded custom”/ }))
    const form = screen.getByRole('dialog', { name:'Add custom exercise' })
    fireEvent.click(within(form).getByRole('button', { name:'Add exercise' }))
    const exercise = await screen.findByRole('button', { name: /^Banded custom/ })
    expect(screen.getByRole('tabpanel')).toContainElement(exercise)
    expect(mocks.createTemplate).not.toHaveBeenCalled()
    expect(mocks.updateTemplate).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name:'Save plan' }))
    await screen.findByText('Plans list')
    expect(mocks.createTemplate).toHaveBeenCalledTimes(1)
    expect(mocks.createTemplate.mock.calls[0]?.[1].days).toMatchObject([
      { exercises: [{ exerciseSource: 'global', exerciseId: 'squat' }] },
      { exercises: [{ exerciseSource: 'user', exerciseId: 'own-1', name: 'Banded custom' }] },
    ])
  })

  it('blocks saving until every line is an exercise, then saves only plan fields', async () => {
    const router = renderPasted()

    expect(await screen.findByRole('textbox', { name: 'Name' })).toHaveValue('Upper / Lower')
    const skipped = screen.getByRole('region', { name: 'Lines not added' })
    expect(within(skipped).getByText('3x12118 kg')).toBeInTheDocument()
    expect(screen.getByTestId('template-save-dock')).toHaveTextContent('Choose 2 exercises to save')
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Choose exercise for Biceps' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Choose for “Biceps”' })).getByRole('button', { name: 'Barbell Curl' }))
    expect(screen.getByText('Biceps 3x12 14 kg')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Create “Out odwodziciel”' }))
    const form = screen.getByRole('dialog', { name: 'Add custom exercise' })
    expect(within(form).getByRole('textbox', { name: 'Name' })).toHaveValue('Out odwodziciel')
    fireEvent.click(within(form).getByRole('button', { name: 'Add exercise' }))
    expect(await screen.findByText('mine')).toBeInTheDocument()

    expect(screen.queryByText(/to save$/)).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await screen.findByText('Plans list')
    expect(router.state.historyAction).toBe('REPLACE')

    const input = mocks.createTemplate.mock.calls[0]?.[1]
    expect(input.name).toBe('Upper / Lower')
    expect(input.days.map((day: { name: string }) => day.name)).toEqual(['Upper', 'Lower'])
    expect(input.days[0].exercises).toEqual([
      { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 60 },
      { exerciseId: 'barbell-curl', exerciseSource: 'global', name: 'Barbell Curl', sets: 3, targetReps: 12, targetWeight: 14 },
      { exerciseId: 'own-1', exerciseSource: 'user', name: 'Out odwodziciel', sets: 3, targetReps: 15, targetWeight: 55 },
    ])
    expect(mocks.createUserExercise).toHaveBeenCalledWith('user-1', expect.objectContaining({ name: 'Out odwodziciel' }))
  })

  it.each([
    ['plan', 'P'.repeat(121), 'Upper', 'Shorten the plan name to 120 characters.'],
    ['day', 'Upper / Lower', 'D'.repeat(81), 'Shorten the name of day 1 to 80 characters.'],
  ])('an imported %s name longer than the server takes is stopped before saving', async (_field, plan, day, message) => {
    const pasted = importPlanText('Upper\nSquat 4x6 90 kg')!
    pasted.name = plan
    pasted.days[0].name = day
    const router = createMemoryRouter([{ path: '/templates/new', element: <TemplateEditorPage /> }], {
      initialEntries: [{ pathname: '/templates/new', state: { pasted, ownerUid: 'user-1' } }],
    })
    render(<RouterProvider router={router} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Save plan' }))
    expect(toast.error).toHaveBeenCalledWith(message)
    expect(mocks.createTemplate).not.toHaveBeenCalled()
  })
})

describe('who a pasted plan belongs to', () => {
  const text = 'Private day\nBench press 4x8 67 kg'

  async function pasteFromPlans() {
    const router = createMemoryRouter([
      { path: '/templates', element: <PastePlanSheet onClose={() => undefined} /> },
      { path: '/templates/new', element: <TemplateEditorPage /> },
    ], { initialEntries: ['/templates'] })
    render(<RouterProvider router={router} />)
    fireEvent.change(screen.getByLabelText('Plan text'), { target: { value: text } })
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await screen.findByRole('button', { name: 'Plan text' })
    return router
  }

  async function leaveAndReturn(router: Awaited<ReturnType<typeof pasteFromPlans>>, uid: string) {
    await act(() => router.navigate(-1))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Leave without saving' })))
    expect(router.state.location.pathname).toBe('/templates')
    act(() => signIn(uid))
    await act(() => router.navigate(1))
    expect(router.state.location.pathname).toBe('/templates/new')
  }

  function expectNothingPasted(router: Awaited<ReturnType<typeof pasteFromPlans>>) {
    expect(screen.queryByRole('button', { name: 'Plan text' })).not.toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('')
    expect(router.state.location.state).toBeNull()
  }

  it('Forward gives the plan back to the account that pasted it', async () => {
    await leaveAndReturn(await pasteFromPlans(), 'user-1')
    fireEvent.click(screen.getByRole('button', { name: 'Plan text' }))
    expect(screen.getByLabelText('Plan text')).toHaveValue(text)
  })

  it('Forward by the next account opens an empty editor and drops the plan from history', async () => {
    const router = await pasteFromPlans()
    await leaveAndReturn(router, 'user-2')
    expectNothingPasted(router)
  })

  it('an account that changes under an open editor does not inherit its plan', async () => {
    const router = await pasteFromPlans()
    await act(async () => signIn('user-2'))
    expectNothingPasted(router)
  })

  it('a history entry from a version that recorded no owner is not shown to anyone', async () => {
    const router = createMemoryRouter([{ path: '/templates/new', element: <TemplateEditorPage /> }],
      { initialEntries: [{ pathname: '/templates/new', state: { pasted: importPlanText(text), planText: text } }] })
    await act(async () => { render(<RouterProvider router={router} />) })
    expectNothingPasted(router)
  })

  it('a legacy Coach link cannot restore a previous account’s unowned tab draft', async () => {
    sessionStorage.setItem('ironlog:template-draft', JSON.stringify({
      name: 'Private A',
      days: [{ name: 'Push A', exercises: [
        { exerciseId: 'bench-press', exerciseSource: 'global', name: 'Bench Press', sets: 4, targetReps: 8, targetWeight: 67 },
      ] }],
    }))
    signIn('user-2')
    const router = createMemoryRouter([{ path: '/templates/new', element: <TemplateEditorPage /> }],
      { initialEntries: ['/templates/new?draft=ai'] })
    render(<RouterProvider router={router} />)
    expectNothingPasted(router)
    expect(screen.getByRole('button', { name: 'Save plan' })).toBeDisabled()
  })

  it('a save that lands after the account changed leaves the next account alone', async () => {
    let finish!: () => void
    const saved = new Promise<void>(resolve => { finish = resolve })
    mocks.createTemplate.mockReset().mockReturnValue(saved)
    vi.mocked(toast.success).mockReset()
    const router = await pasteFromPlans()
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    await act(async () => signIn('user-2'))
    saveLandingPlan('Squat 3x5')
    await act(async () => finish())
    expect(mocks.createTemplate.mock.calls[0]?.[0]).toBe('user-1')
    expect(router.state.location.pathname).toBe('/templates/new')
    expect(readLandingPlan()).toBe('Squat 3x5')
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('only offers a landing plan to its account until it is saved', async () => {
    saveLandingPlan(text)
    claimLandingPlan('user-1', text)
    const openTrain = () => {
      const router = createMemoryRouter([
        { path: '/dashboard', element: <FirstToday onCreated={() => undefined} onEmpty={() => undefined} opening={false} /> },
        { path: '/templates/new', element: <TemplateEditorPage /> },
      ], { initialEntries: ['/dashboard'] })
      return render(<RouterProvider router={router} />)
    }
    openTrain().unmount()
    expect(readLandingPlan()).toBeNull()

    signIn('user-2')
    const second = openTrain()
    expect(screen.getByRole('button', { name: 'Paste a plan' })).toBeInTheDocument()
    second.unmount()

    signIn('user-1')
    openTrain()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save your pasted plan' })))
    mocks.createTemplate.mockReset().mockResolvedValue(undefined)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save plan' })))
    expect(mocks.createTemplate.mock.calls[0]?.[0]).toBe('user-1')
    expect(screen.getByRole('button', { name: 'Paste a plan' })).toBeInTheDocument()
  })
})
