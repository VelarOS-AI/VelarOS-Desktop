import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

export interface UseDismissOnWindowInteractOptions {
  enabled: boolean
  onDismiss: () => void
  /** @default true */
  mouseDown?: boolean
  /** Capture-phase window scroll; matches existing workbench overlay dismiss behavior. @default true */
  scroll?: boolean
  /** @default true */
  escapeKey?: boolean
  /** When true, mousedown does not trigger dismiss (scroll / Escape unchanged). */
  ignoreMouseDown?: (event: globalThis.MouseEvent) => boolean
}

/**
 * Dismiss floating UI on outside mousedown, window scroll, or Escape.
 * Centralizes the workbench context-menu / toolbar-menu pattern.
 */
export function useDismissOnWindowInteract({
  enabled,
  onDismiss,
  mouseDown = true,
  scroll = true,
  escapeKey = true,
  ignoreMouseDown,
}: UseDismissOnWindowInteractOptions): void {
  const invokeDismiss = useMemoizedFn(() => {
    onDismiss()
  })
  const ignoreMouseDownLatest = useLatest(ignoreMouseDown)

  const handleDismissMouseDown = useMemoizedFn((event: globalThis.MouseEvent): void => {
    if (ignoreMouseDownLatest.current?.(event)) {
      return
    }
    invokeDismiss()
  })

  const handleDismissEscapeKey = useMemoizedFn((event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      invokeDismiss()
    }
  })

  useEventListener('mousedown', handleDismissMouseDown, { enable: enabled && mouseDown })

  useEventListener('scroll', invokeDismiss, {
    capture: true,
    enable: enabled && scroll,
  })

  useEventListener('keydown', handleDismissEscapeKey, { enable: enabled && escapeKey })
}
