import { test } from 'node:test'
import assert from 'node:assert/strict'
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
