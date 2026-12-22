// 共用舞台持有聊天列和文件栏的尺寸；指针清理沿用共享 UI 的生命周期。
import {
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { usePointerResize } from '@velaros-ai/ui/hooks/usePointerResize'

const ChatRailWidth = { initial: 560, minimum: 352, maximum: 720 }
const FilePanelWidth = { initial: 300, minimum: 220, maximum: 440 }
const MinimumStageWidth = 420
const MinimumInlineStageWidth = 920

type ResizablePane = 'stage' | 'file'

interface ResizeContext {
  containerWidth: number
  isFilePanelInline: boolean
  stageWidth: number
  startWidth: number
}

interface WorkbenchStageLayoutOptions {
  hasStage: boolean
  debugOpen: boolean
  expanded: boolean
  open: boolean
}

interface WorkbenchStageLayout {
  contentRef: RefObject<Nullable<HTMLDivElement>>
  stagePaneRef: RefObject<Nullable<HTMLDivElement>>
  chatRailWidth: number
  minChatRailWidth: number
  maxChatRailWidth: number
  onStageResizeKeyDown(event: KeyboardEvent<HTMLElement>): void
  resetStageWidth(): void
  filePanelWidth: number
  isFilePanelInline: boolean
  onStageResizePointerDown(event: PointerEvent<HTMLElement>): void
  onFilePanelResizePointerDown(event: PointerEvent<HTMLElement>): void
}

export function useWorkbenchStageLayout({
  hasStage,
  debugOpen,
  expanded,
  open,
}: WorkbenchStageLayoutOptions): WorkbenchStageLayout {
  const contentRef = useRef<Nullable<HTMLDivElement>>(null)
  const stagePaneRef = useRef<Nullable<HTMLDivElement>>(null)
  const [chatRailWidth, setChatRailWidth] = useState(ChatRailWidth.initial)
  const preferredRailWidth = useRef(ChatRailWidth.initial)
  const [maxChatRailWidth, setMaxChatRailWidth] = useState(ChatRailWidth.maximum)
  const [filePanelWidth, setFilePanelWidth] = useState(FilePanelWidth.initial)
  const [isFilePanelInline, setIsFilePanelInline] = useState(false)
  // 拖动回调在同一帧读到刚更新的尺寸，避免 React 下一帧提交前使用旧宽度。
  const size = useRef({ chatRailWidth, filePanelWidth, isFilePanelInline })

  const sync = useCallback((): void => {
    const containerWidth = contentRef.current?.getBoundingClientRect().width ?? window.innerWidth
    const stageWidth = stagePaneRef.current?.getBoundingClientRect().width ?? 0
    const inline = stageWidth >= MinimumInlineStageWidth
    const railWidth = clampChatRailWidth(preferredRailWidth.current, containerWidth)
    setMaxChatRailWidth(clampChatRailWidth(ChatRailWidth.maximum, containerWidth))
    const filesWidth = clampFilePanelWidth(size.current.filePanelWidth, stageWidth, inline)
    size.current = {
      chatRailWidth: railWidth,
      filePanelWidth: filesWidth,
      isFilePanelInline: inline,
    }
    setChatRailWidth(railWidth)
    setFilePanelWidth(filesWidth)
    setIsFilePanelInline(inline)
  }, [])

  useLayoutEffect(() => {
    sync()
    const observer = window.ResizeObserver ? new window.ResizeObserver(sync) : null
    if (contentRef.current) observer?.observe(contentRef.current)
    if (stagePaneRef.current) observer?.observe(stagePaneRef.current)
    window.addEventListener('resize', sync)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', sync)
    }
  }, [hasStage, sync])

  useLayoutEffect(sync, [debugOpen, expanded, open, sync])

  const resizeRail = useCallback((width: number, containerWidth: number): void => {
    const next = clampChatRailWidth(width, containerWidth)
    preferredRailWidth.current = next
    size.current.chatRailWidth = next
    setChatRailWidth(next)
  }, [])

  const resetStageWidth = (): void => {
    preferredRailWidth.current = ChatRailWidth.initial
    sync()
  }

  const onStageResizeKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.altKey || event.metaKey || event.ctrlKey) return
    const step = event.shiftKey ? 64 : 16
    let width: number
    switch (event.key) {
      case 'ArrowLeft':
        width = chatRailWidth - step
        break
      case 'ArrowRight':
        width = chatRailWidth + step
        break
      case 'Home':
        width = ChatRailWidth.minimum
        break
      case 'End':
        width = maxChatRailWidth
        break
      default:
        return
    }
    event.preventDefault()
    resizeRail(width, contentRef.current?.clientWidth ?? window.innerWidth)
  }

  const beginResize = usePointerResize<ResizablePane, ResizeContext>({
    cursor: 'col-resize',
    onResizeStart: (pane) => ({
      containerWidth: contentRef.current?.getBoundingClientRect().width ?? window.innerWidth,
      stageWidth: stagePaneRef.current?.getBoundingClientRect().width ?? window.innerWidth,
      isFilePanelInline: size.current.isFilePanelInline,
      startWidth: pane === 'stage' ? size.current.chatRailWidth : size.current.filePanelWidth,
    }),
    onResize: (pane, move, context) => {
      if (pane === 'stage') {
        resizeRail(context.startWidth + move.deltaX, context.containerWidth)
        return
      }
      const width = clampFilePanelWidth(
        context.startWidth + move.deltaX,
        context.stageWidth,
        context.isFilePanelInline
      )
      size.current.filePanelWidth = width
      setFilePanelWidth(width)
    },
  })
  const onStageResizePointerDown = useCallback(
    (event: Parameters<typeof beginResize>[1]): void => beginResize('stage', event),
    [beginResize]
  )
  const onFilePanelResizePointerDown = useCallback(
    (event: Parameters<typeof beginResize>[1]): void => beginResize('file', event),
    [beginResize]
  )

  return {
    contentRef,
    stagePaneRef,
    chatRailWidth,
    minChatRailWidth: ChatRailWidth.minimum,
    maxChatRailWidth,
    onStageResizeKeyDown,
    resetStageWidth,
    filePanelWidth,
    isFilePanelInline,
    onStageResizePointerDown,
    onFilePanelResizePointerDown,
  }
}

function clampChatRailWidth(width: number, containerWidth: number): number {
  const maximum =
    containerWidth > 0
      ? Math.max(
          ChatRailWidth.minimum,
          Math.min(ChatRailWidth.maximum, containerWidth - MinimumStageWidth)
        )
      : ChatRailWidth.maximum
  return Math.max(ChatRailWidth.minimum, Math.min(maximum, width))
}

function clampFilePanelWidth(width: number, stageWidth: number, inline: boolean): number {
  const maximum =
    stageWidth > 0
      ? Math.max(
          FilePanelWidth.minimum,
          Math.min(
            FilePanelWidth.maximum,
            inline ? stageWidth - MinimumStageWidth : Math.floor(stageWidth * 0.82)
          )
        )
      : FilePanelWidth.maximum
  return Math.max(FilePanelWidth.minimum, Math.min(maximum, width))
}
