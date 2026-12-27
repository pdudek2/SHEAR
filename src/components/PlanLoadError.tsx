import { Button } from './ui'

interface Props {
  message: string
  onRetry: () => void
  onBack?: () => void
}

export default function PlanLoadError({ message, onRetry, onBack }: Props) {
  return (
    <div className="planner-status mx-auto" role="alert">
      <p className="text-lg font-semibold">{message}</p>
      <p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>
        Check your connection and try again.
      </p>
      <div className="mt-6 flex flex-col gap-2 sm:flex-row">
        <Button type="button" className="min-w-[12rem]" onClick={onRetry}>Try again</Button>
        {onBack && <Button type="button" variant="ghost" onClick={onBack}>Back to plans</Button>}
      </div>
    </div>
  )
}
