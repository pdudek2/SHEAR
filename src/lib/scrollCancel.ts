export function listenForUserScrollCancel(onCancel: () => void): () => void {
  window.addEventListener('wheel', onCancel, { passive: true })
  window.addEventListener('touchstart', onCancel, { passive: true })
  window.addEventListener('pointerdown', onCancel, { passive: true })
  window.addEventListener('keydown', onCancel)
  return () => {
    window.removeEventListener('wheel', onCancel)
    window.removeEventListener('touchstart', onCancel)
    window.removeEventListener('pointerdown', onCancel)
    window.removeEventListener('keydown', onCancel)
  }
}
