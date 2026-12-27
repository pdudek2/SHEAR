import { BRAND_MARK } from '../shared/brandMark'

export default function BrandMark() {
  return (
    <svg viewBox={BRAND_MARK.viewBox} aria-hidden="true" focusable="false">
      <path d={BRAND_MARK.upper} fill="currentColor" />
      <rect {...BRAND_MARK.cut} style={{ fill: 'var(--seam)' }} />
      <path d={BRAND_MARK.lower} fill="currentColor" />
    </svg>
  )
}
