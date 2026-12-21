import { motion } from 'framer-motion'
import { SPRING } from '../../shared/motion'

export default function SetProgress({ segments }: { segments: { total: number; done: number }[] }) {
  return (
    <div className="set-progress" aria-hidden="true">
      {segments.map(({ total, done }, index) => total > 0 && (
        <span key={index} style={{ flex: total }} data-complete={total === done || undefined}>
          <motion.i initial={false} animate={{ scaleX: done / total }} transition={{ type: 'spring', ...SPRING.layout }} />
        </span>
      ))}
    </div>
  )
}
