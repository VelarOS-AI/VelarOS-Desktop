import { useLayoutEffect, useRef } from 'react'

interface PreviewReturnPoint {
  target: HTMLElement
  selection?: {
    start: number
    end: number
    direction: HTMLTextAreaElement['selectionDirection']
    scrollTop: number
  }
}

const composerSelector = '[data-chat-input-root] textarea'

function returnPoint(target: HTMLElement): PreviewReturnPoint {
  if (!(target instanceof HTMLTextAreaElement)) return { target }
  return {
    target,
    selection: {
      start: target.selectionStart,
      end: target.selectionEnd,
      direction: target.selectionDirection,
      scrollTop: target.scrollTop,
    },
  }
}

/** 预览保留原来的聊天 DOM。只在同一会话主动收起面板时，回到离开前的控件。 */
export function useChatPreviewFocus(
  rail: Nullable<HTMLDivElement>,
  open: boolean,
  sessionId: string
): void {
  const saved = useRef<Nullable<PreviewReturnPoint>>(null)
  const wasOpen = useRef(false)

  useLayoutEffect(() => {
    saved.current = null
    wasOpen.current = false
    if (!rail) return

    // 点击链接或顶栏按钮会先让输入框失焦，在此之前记住尚未提交的选择和卷动位置。
    const remember = (event: PointerEvent): void => {
      const active = document.activeElement
      if (
        active instanceof HTMLTextAreaElement &&
        rail.contains(active) &&
        active.matches(composerSelector)
      ) {
        saved.current = returnPoint(active)
        return
      }
      if (wasOpen.current || !(event.target instanceof Element)) return
      const origin = event.target.closest<HTMLElement>('a, button')
      saved.current =
        origin && (rail.contains(origin) || origin.closest('header')) ? returnPoint(origin) : null
    }
    const rememberFocus = (event: FocusEvent): void => {
      if (!(event.target instanceof HTMLElement) || !rail.contains(event.target)) return
      if (event.target.matches(composerSelector)) saved.current = returnPoint(event.target)
      else if (
        !wasOpen.current &&
        (!saved.current?.selection || event.target.matches(':focus-visible'))
      )
        saved.current = returnPoint(event.target)
    }
    const rememberSelection = (event: FocusEvent): void => {
      if (event.target instanceof HTMLTextAreaElement && event.target.matches(composerSelector)) {
        saved.current = returnPoint(event.target)
      }
    }
    document.addEventListener('pointerdown', remember, true)
    rail.addEventListener('focusin', rememberFocus)
    rail.addEventListener('focusout', rememberSelection)
    return () => {
      document.removeEventListener('pointerdown', remember, true)
      rail.removeEventListener('focusin', rememberFocus)
      rail.removeEventListener('focusout', rememberSelection)
    }
  }, [rail, sessionId])

  useLayoutEffect(() => {
    const closing = wasOpen.current && !open
    wasOpen.current = open
    if (!closing || !rail) return
    const point = saved.current
    saved.current = null
    if (!point) return
    const { target, selection } = point
    if (!target.isConnected || !target.getClientRects().length) return
    target.focus({ preventScroll: true })
    if (selection && target instanceof HTMLTextAreaElement) {
      target.setSelectionRange(selection.start, selection.end, selection.direction)
      target.scrollTop = selection.scrollTop
    }
  }, [open, rail, sessionId])
}
