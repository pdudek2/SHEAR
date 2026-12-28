import { flingSpeed } from '../../src/shared/motion'

export type Track = { t: number; y: number }[]

// How far a finger went and how fast it left. Android draws moves a little ahead of the finger but reports the lift where
// it is, so the lift's place would read as a turn back up; only its time counts for speed.
export function letGo(track: Track, up: Track[number]) {
  return { moved: up.y - track[0]!.y, speed: flingSpeed([...track, { t: up.t, y: track.at(-1)!.y }]) }
}
