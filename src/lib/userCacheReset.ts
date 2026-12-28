const resetters = new Set<() => void>()

export function registerUserCacheReset(reset: () => void): void {
  resetters.add(reset)
}

export function resetUserCaches(): void {
  for (const reset of resetters) reset()
}
