import { test } from 'node:test'
import assert from 'node:assert/strict'
import { workoutQuestion, workoutTap } from '../../src/shared/workoutPress'
import { connectDialogHost, showDialog, type Dialog } from './dialogState'

test('a caller closes only the dialog it opened, without answering it', () => {
  let shown: Dialog | null = null
  const disconnect = connectDialogHost((update) => { shown = update(shown) })
  const title = () => shown?.title ?? null
  const answers: string[] = []
  const closeLeave = showDialog('Leave editor?', undefined, [{ text: 'Stay', style: 'cancel', onPress: () => answers.push('stay') }], { onDismiss: () => answers.push('dismissed') })
  closeLeave()
  assert.equal(title(), null)

  const closeOld = showDialog('Leave editor?')
  showDialog('Workout changed')
  closeOld(); closeLeave()
  assert.equal(title(), 'Workout changed')
  assert.deepEqual(answers, [])
  disconnect()
})

test('a second tap cannot answer an opening workout question or log the next set as it closes', (t) => {
  let now = 100
  t.mock.method(performance, 'now', () => now)
  let shown: Dialog | null = null
  const disconnect = connectDialogHost(update => { shown = update(shown) })
  const intercept = () => shown?.captureTouch?.() ?? false
  const answer = (time: number) => shown?.onAnswer?.(time)
  try {
    showDialog('185.75 kg?', undefined, [{ text: 'Fix' }, { text: 'Log anyway' }], workoutQuestion())
    now += 190
    assert.equal(intercept(), true)
    now += 110
    assert.equal(intercept(), false)
    answer(1600)
    let logged = 0
    const log = workoutTap(() => logged++)
    // JS is busy dismissing the modal when Android reports the second tap.
    now += 350
    log({ nativeEvent: { timestamp: 1772 } })
    assert.equal(logged, 0)
    log({ nativeEvent: { timestamp: 1900 } })
    assert.equal(logged, 1)
    showDialog('Another question')
    assert.equal(intercept(), false)
  } finally { disconnect() }
})
