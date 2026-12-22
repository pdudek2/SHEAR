import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import ProfilePage from '../ProfilePage'

const savedProfile = {
  displayName: 'Jan',
  weeklyGoal: 4,
  primaryGoal: 'hypertrophy',
  units: 'kg',
  createdAt: 1,
}

const mocks = vi.hoisted(() => ({
  profile: null as unknown as Record<string, unknown>,
  setProfile: vi.fn(),
  updateProfile: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
  NotConfirmed: class extends Error {},
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: () => ({ user: { uid: 'user-1' } }),
}))

vi.mock('../../store/profileStore', () => ({
  useProfileStore: () => ({
    profile: mocks.profile,
    setProfile: mocks.setProfile,
  }),
}))

vi.mock('../../lib/userProfile', () => ({
  updateProfile: mocks.updateProfile,
  ProfileSaveNotConfirmedError: mocks.NotConfirmed,
}))

vi.mock('sonner', () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
  },
}))

beforeEach(() => {
  mocks.profile = savedProfile
  mocks.setProfile.mockReset().mockImplementation((_uid: string, profile: Record<string, unknown>) => { mocks.profile = profile })
  mocks.updateProfile.mockReset().mockResolvedValue(undefined)
  mocks.toastSuccess.mockReset()
  mocks.toastError.mockReset()
})

function enterName(name: string) {
  if (!screen.queryByRole('textbox', { name: 'Name' })) fireEvent.click(screen.getByRole('button', { name: 'Edit name' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: name } })
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
}

describe('ProfilePage hierarchy and settings', () => {
  it('renders one concise settings hierarchy without duplicated account copy', () => {
    render(<ProfilePage />, { wrapper: MemoryRouter })

    expect(screen.getByRole('heading', { name: 'Profile' })).toBeInTheDocument()

    const goalGroup = screen.getByRole('group', { name: 'Primary goal' })
    expect(within(goalGroup).getAllByRole('button')).toHaveLength(4)
    expect(within(goalGroup).getByRole('button', { name: 'Muscle growth' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText('Volume and progression')).not.toBeInTheDocument()
    expect(screen.queryByText('Calorie deficit and cardio')).not.toBeInTheDocument()

    const days = within(screen.getByRole('group', { name: 'Workouts per week' }))
    expect(days.getAllByRole('button')).toHaveLength(7)
    expect(days.getByRole('button', { name: '4' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('group', { name: 'Weight units' })).toBeInTheDocument()

    expect(screen.queryByText(/GA4|Contentsquare|Hotjar/i)).not.toBeInTheDocument()
  })

  it('preserves a stored weekly goal above seven when changing units', async () => {
    mocks.profile = { ...savedProfile, weeklyGoal: 12 }
    render(<ProfilePage />, { wrapper: MemoryRouter })
    expect(screen.getByText('12')).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'lbs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(mocks.setProfile).toHaveBeenCalledWith('user-1', expect.objectContaining({ weeklyGoal: 12, units: 'lbs' })))
  })

  it('saves the selected settings and leaves success feedback to the toast', async () => {
    render(<ProfilePage />, { wrapper: MemoryRouter })

    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    enterName('Jan ')
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()

    enterName('  Anna  ')
    fireEvent.click(screen.getByRole('button', { name: 'Strength' }))
    fireEvent.click(screen.getByRole('button', { name: '5' }))
    fireEvent.click(screen.getByRole('button', { name: 'lbs' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith('user-1', {
        displayName: 'Anna',
        primaryGoal: 'strength',
        weeklyGoal: 5,
        units: 'lbs',
      })
    })
    expect(mocks.setProfile).toHaveBeenCalledWith('user-1', {
      ...savedProfile,
      displayName: 'Anna',
      primaryGoal: 'strength',
      weeklyGoal: 5,
      units: 'lbs',
    })
    expect(mocks.toastSuccess).toHaveBeenCalledWith('Profile saved')
    expect(screen.queryByRole('button', { name: 'Save changes' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Zapisano/)).not.toBeInTheDocument()
  })

  it('keeps validation and save failures explicit', async () => {
    render(<ProfilePage />, { wrapper: MemoryRouter })

    enterName('   ')

    expect(screen.getByRole('alert')).toHaveTextContent('Enter your name')
    expect(mocks.updateProfile).not.toHaveBeenCalled()

    mocks.updateProfile.mockRejectedValueOnce(new Error('offline'))
    enterName('Jana')
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(mocks.toastError).toHaveBeenCalledWith('Could not save. Try again.')
    })
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  })

  it('counts a save still queued after the timeout as saved', async () => {
    mocks.updateProfile.mockRejectedValueOnce(new mocks.NotConfirmed())
    render(<ProfilePage />, { wrapper: MemoryRouter })

    enterName('Jana')
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => {
      expect(mocks.toastSuccess).toHaveBeenCalledWith('Profile saved')
    })
    expect(mocks.setProfile).toHaveBeenCalledWith('user-1', expect.objectContaining({ displayName: 'Jana' }))
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
