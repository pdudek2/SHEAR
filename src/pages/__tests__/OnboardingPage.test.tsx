import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import OnboardingPage from '../OnboardingPage'

const mocks = vi.hoisted(() => ({
  saveProfile: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('../../store/authStore', () => ({
  useAuthStore: () => ({ user: { uid: 'user-1' } }),
}))

vi.mock('../../store/profileStore', () => ({
  useProfileStore: () => ({ setProfile: vi.fn() }),
}))

vi.mock('../../lib/userProfile', () => ({
  saveProfile: mocks.saveProfile,
}))

vi.mock('sonner', () => ({
  toast: { error: mocks.toastError },
}))

describe('OnboardingPage hierarchy', () => {
  beforeEach(() => {
    mocks.saveProfile.mockReset()
    mocks.toastError.mockReset()
  })

  it('starts with defaults and submits the selected preferences', () => {
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>,
    )

    mocks.saveProfile.mockReturnValue(new Promise(() => undefined))
    const goals = screen.getByRole('button', { name: /Primary goal.*Muscle growth/ })
    const weekly = within(screen.getByRole('group', { name: 'Workouts per week' }))
    const units = within(screen.getByRole('group', { name: 'Weight units' }))
    expect(weekly.getByRole('button', { name: '3' })).toHaveAttribute('aria-pressed', 'true')
    expect(units.getByRole('button', { name: 'kg' })).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(goals)
    fireEvent.click(screen.getByRole('button', { name: 'Strength' }))
    fireEvent.click(weekly.getByRole('button', { name: '7' }))
    fireEvent.click(units.getByRole('button', { name: 'lbs' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'A' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(mocks.saveProfile).toHaveBeenCalledWith('user-1', expect.objectContaining({
      displayName: 'A', weeklyGoal: 7, units: 'lbs', primaryGoal: 'strength',
    }))
  })

  it('validates the name and keeps the form usable after a failed save', async () => {
    mocks.saveProfile.mockRejectedValue(new Error('offline'))
    render(
      <MemoryRouter>
        <OnboardingPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Enter your name')).toBeInTheDocument()
    expect(mocks.saveProfile).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Patryk ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your profile')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled())
    expect(mocks.saveProfile).toHaveBeenCalledWith('user-1', expect.objectContaining({ displayName: 'Patryk' }))
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })
})
