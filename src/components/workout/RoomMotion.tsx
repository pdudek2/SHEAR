import { Component } from 'react'
import { captureRoom, playRoom } from './setRoom'

type Room = ReturnType<typeof captureRoom>

// Moves the list from what was on screen to the exercise and set named by `at`, whoever chose them. A class, because only
// getSnapshotBeforeUpdate sees the page before React changes it. It stands after whatever scrolls the page in the same commit.
export default class RoomMotion extends Component<{ at: string }> {
  getSnapshotBeforeUpdate(previous: { at: string }): Room {
    return previous.at === this.props.at ? null : captureRoom(document.querySelector('.workout-exercise-stack'))
  }

  componentDidUpdate(_props: { at: string }, _state: unknown, room: Room) {
    if (room) playRoom(room, true)
  }

  render() {
    return null
  }
}
