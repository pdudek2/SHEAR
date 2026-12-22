import { useImperativeHandle, useRef, type Ref } from 'react'
import { TextInput, type TextInputProps } from 'react-native'

type Props = Omit<TextInputProps, 'selectTextOnFocus'> & {
  ref?: Ref<TextInput>
  value: string
  selectAll?: boolean
}

export function SelectOnFocusInput({ ref, selectAll = true, onFocus, ...props }: Props) {
  const input = useRef<TextInput>(null)
  useImperativeHandle(ref, () => input.current!, [])

  return <TextInput {...props} ref={input} onFocus={event => {
    if (selectAll && props.value.length) input.current?.setSelection(0, props.value.length)
    onFocus?.(event)
  }} />
}
