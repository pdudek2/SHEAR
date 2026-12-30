export type DialogButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void }
type DialogOptions = { preferCancel?: boolean; onDismiss?: () => void; captureTouch?: () => boolean; onAnswer?: (time: number) => void }
export type Dialog = DialogOptions & { title: string; message?: string; buttons: DialogButton[] }
type Present = (update: (current: Dialog | null) => Dialog | null) => void

let present: Present | null = null

export function connectDialogHost(host: Present): () => void {
  present = host
  return () => { if (present === host) present = null }
}

// The returned function closes this dialog without answering it, and leaves alone any dialog shown since.
export function showDialog(title: string, message?: string, buttons: DialogButton[] = [{ text: 'OK' }], options?: DialogOptions): () => void {
  const dialog: Dialog = { title, message, buttons, ...options }
  present?.(() => dialog)
  return () => present?.((current) => current === dialog ? null : current)
}
