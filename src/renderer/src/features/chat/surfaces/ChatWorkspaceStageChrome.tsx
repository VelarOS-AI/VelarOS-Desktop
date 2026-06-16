import {
  type CSSProperties,
  lazy,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'
import {
  CornersInIcon,
  CornersOutIcon,
  FolderIcon,
  SidebarSimpleIcon,
  WrenchIcon,
} from '@phosphor-icons/react'

import type { ChatMessage, WorkspaceRootEntry } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { listWorkerThreadsForTranscriptStage } from '@components/chat/conversation/worker-threads/workerThreadTimeline.pure'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import type { ChatWorkerThread } from '@hooks/chat'
import { resolveChatWorkspaceStageActivePath } from '@/features/chat/surfaces/chatWorkspaceStageActivePath'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { resolveChatWorkspaceStageSessionChanges } from '@/features/chat/surfaces/chatWorkspaceStageSessionChanges'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const ChatWorkspaceStageTopBarControlsId = 'chat-workspace-stage-topbar-controls'

const LazyChatWorkspaceWorkbenchStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatWorkspaceWorkbenchStage').then((module) => ({
    default: module.ChatWorkspaceWorkbenchStage,
  }))
)
const LazyChatSystemWorkspaceStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatSystemWorkspaceStage').then((module) => ({
    default: module.ChatSystemWorkspaceStage,
  }))
)
const LazyChatWorkerThreadStage = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadStage').then((module) => ({
    default: module.WorkerThreadStage,
  }))
)

const DefaultWorkspaceStageChatRailWidth = 512
const MinimumWorkspaceStageChatRailWidth = 352
const MaximumWorkspaceStageChatRailWidth = 720
const MinimumWorkspaceStageWorkbenchWidth = 420
const DefaultWorkspaceStageFilePanelWidth = 300
const MinimumWorkspaceStageFilePanelWidth = 220
const MaximumWorkspaceStageFilePanelWidth = 440
const MinimumInlineWorkspaceStageWidth = 920
const EmptyWorkerThreads: ChatWorkerThread[] = []

function clampWorkspaceStageChatRailWidth(
  width: number,
  containerWidth = window.innerWidth
): number {
  const availableMaximumWidth =
    containerWidth > 0
      ? Math.max(
          MinimumWorkspaceStageChatRailWidth,
          Math.min(
            MaximumWorkspaceStageChatRailWidth,
            containerWidth - MinimumWorkspaceStageWorkbenchWidth
          )
        )
      : MaximumWorkspaceStageChatRailWidth

  return Math.max(MinimumWorkspaceStageChatRailWidth, Math.min(availableMaximumWidth, width))
}

function clampWorkspaceStageFilePanelWidth(
  width: number,
  stageWidth = window.innerWidth,
  isInline: boolean
): number {
  const availableMaximumWidth =
    stageWidth > 0
      ? Math.max(
          MinimumWorkspaceStageFilePanelWidth,
          Math.min(
            MaximumWorkspaceStageFilePanelWidth,
            isInline
              ? stageWidth - MinimumWorkspaceStageWorkbenchWidth
              : Math.floor(stageWidth * 0.82)
          )
        )
      : MaximumWorkspaceStageFilePanelWidth

  return Math.max(MinimumWorkspaceStageFilePanelWidth, Math.min(availableMaximumWidth, width))
}

type ChatWorkspaceStageChromeChildren =
  | ReactNode
  | ((actions: ChatWorkspaceStageFileActions) => ReactNode)

interface ChatWorkspaceStageChromeProps {
  children: ChatWorkspaceStageChromeChildren
  debugOpen: boolean
  isSystemWorkspaceActive?: boolean
  messages: ChatMessage[]
  requestedWorkspacePath?: LooseOptional<string>
  requestedSystemWorkspacePath?: LooseOptional<string>
  sessionId: string
  selectedWorkerThreadId?: LooseOptional<string>
  workerThreads?: ChatWorkerThread[]
  workspaceRoots?: WorkspaceRootEntry[]
  workspaceRootPath?: LooseOptional<string>
  onDebugOpenChange?: (open: boolean) => void
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onRequestedSystemWorkspacePathConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  onSelectedWorkerThreadIdChange?: (threadId: Nullable<string>) => void
}

export function ChatWorkspaceStageChrome({
  children,
  debugOpen,
  isSystemWorkspaceActive = false,
  messages,
  onDebugOpenChange,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  onRequestedSystemWorkspacePathConsumed,
  onRequestedWorkspacePathConsumed,
  onSelectedWorkerThreadIdChange,
  requestedWorkspacePath = null,
  requestedSystemWorkspacePath = null,
  selectedWorkerThreadId = null,
  sessionId,
  workerThreads = EmptyWorkerThreads,
  workspaceRoots,
  workspaceRootPath = null,
}: ChatWorkspaceStageChromeProps): ReactElement {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const [topBarControlsHost, setTopBarControlsHost] = useState<Nullable<HTMLElement>>(null)
  const [stageFileActions, setStageFileActions] = useState<ChatWorkspaceStageFileActions>(
    EmptyChatWorkspaceStageFileActions
  )
  const contentRef = useRef<Nullable<HTMLDivElement>>(null)
  const stagePaneRef = useRef<Nullable<HTMLDivElement>>(null)
  const [chatRailWidth, setChatRailWidth] = useState(DefaultWorkspaceStageChatRailWidth)
  const [filePanelWidth, setFilePanelWidth] = useState(DefaultWorkspaceStageFilePanelWidth)
  const [isWorkspaceStageExpanded, setIsWorkspaceStageExpanded] = useState(false)
  const [isWorkspaceStageFilePanelOpen, setIsWorkspaceStageFilePanelOpen] = useState(false)
  const [isWorkspaceStageFilePanelInline, setIsWorkspaceStageFilePanelInline] = useState(false)
  const [isWorkspaceStageOpen, setIsWorkspaceStageOpen] = useState(false)
  const [closedWorkerThreadIds, setClosedWorkerThreadIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [pendingFileChangeEntry, setPendingFileChangeEntry] =
    useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [pendingReviewFileChangeEntries, setPendingReviewFileChangeEntries] =
    useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const chatRailWidthRef = useRef(chatRailWidth)
  const filePanelWidthRef = useRef(filePanelWidth)
  const isWorkspaceStageFilePanelInlineRef = useRef(isWorkspaceStageFilePanelInline)
  const hasProjectStage = !!workspaceRootPath
  const hasSystemFileStage = isSystemWorkspaceActive
  const stageWorkerThreads = useMemo(
    () => listWorkerThreadsForTranscriptStage(messages, workerThreads),
    [messages, workerThreads]
  )
  const visibleWorkerThreads = useMemo(
    () =>
      stageWorkerThreads.filter(
        (thread) =>
          thread.threadId === selectedWorkerThreadId || !closedWorkerThreadIds.has(thread.threadId)
      ),
    [closedWorkerThreadIds, selectedWorkerThreadId, stageWorkerThreads]
  )
  const selectedWorkerThread = selectedWorkerThreadId
    ? (stageWorkerThreads.find((thread) => thread.threadId === selectedWorkerThreadId) ?? null)
    : null
  const hasWorkerThreadStage = !!selectedWorkerThread
  const isWorkerThreadPaneActive = !!selectedWorkerThread
  const hasWorkspaceStageControls = hasProjectStage || hasSystemFileStage || hasWorkerThreadStage
  const hasWorkspaceStage = hasWorkspaceStageControls || hasWorkerThreadStage
  const hasRequestedWorkspaceStagePath =
    !!requestedWorkspacePath?.trim() || !!requestedSystemWorkspacePath?.trim()
  const activeWorkspacePath = requestedWorkspacePath ?? resolveChatWorkspaceStageActivePath(messages)
  const sessionChangeEntries = resolveChatWorkspaceStageSessionChanges(messages)
  const contentStyle = optionalWhen(hasWorkspaceStage, {
    '--chat-workspace-rail-width': `${chatRailWidth}px`,
  } as CSSProperties)

  const handleChatRailFileChangeOpen = useCallback(
    (entry: FileChangeSummaryListEntry): void => {
      onSelectedWorkerThreadIdChange?.(null)
      setIsWorkspaceStageOpen(true)
      setIsWorkspaceStageExpanded(false)
      setPendingReviewFileChangeEntries(null)
      setPendingFileChangeEntry(entry)
    },
    [onSelectedWorkerThreadIdChange]
  )

  const handleChatRailFileChangesReview = useCallback(
    (entries: FileChangeSummaryListEntry[]): void => {
      onSelectedWorkerThreadIdChange?.(null)
      setIsWorkspaceStageOpen(true)
      setIsWorkspaceStageExpanded(false)
      setPendingFileChangeEntry(null)
      setPendingReviewFileChangeEntries(entries)
    },
    [onSelectedWorkerThreadIdChange]
  )

  const chatRailFileActions = useMemo<ChatWorkspaceStageFileActions>(
    () => ({
      ...stageFileActions,
      onOpenFileChange: handleChatRailFileChangeOpen,
      onReviewFileChanges: handleChatRailFileChangesReview,
    }),
    [handleChatRailFileChangeOpen, handleChatRailFileChangesReview, stageFileActions]
  )
  const chatRail = isFunction(children) ? children(chatRailFileActions) : children

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(ChatWorkspaceStageTopBarControlsId))
  }, [])

  useEffect(() => {
    if (!hasRequestedWorkspaceStagePath) return

    onSelectedWorkerThreadIdChange?.(null)
    setIsWorkspaceStageOpen(true)
  }, [hasRequestedWorkspaceStagePath, onSelectedWorkerThreadIdChange])

  useEffect(() => {
    if (!selectedWorkerThreadId) return

    if (!selectedWorkerThread) {
      const replacementThread =
        selectedWorkerThreadId.startsWith('dispatch:') ? (visibleWorkerThreads[0] ?? null) : null
      if (replacementThread) {
        onSelectedWorkerThreadIdChange?.(replacementThread.threadId)
        return
      }

      onSelectedWorkerThreadIdChange?.(null)
      return
    }

    setClosedWorkerThreadIds((current) => {
      if (!current.has(selectedWorkerThreadId)) return current

      const next = new Set(current)
      next.delete(selectedWorkerThreadId)
      return next
    })
    setIsWorkspaceStageOpen(true)
    setIsWorkspaceStageExpanded(false)
  }, [
    onSelectedWorkerThreadIdChange,
    selectedWorkerThread,
    selectedWorkerThreadId,
    visibleWorkerThreads,
  ])

  useEffect(() => {
    chatRailWidthRef.current = chatRailWidth
  }, [chatRailWidth])

  useEffect(() => {
    filePanelWidthRef.current = filePanelWidth
  }, [filePanelWidth])

  useEffect(() => {
    isWorkspaceStageFilePanelInlineRef.current = isWorkspaceStageFilePanelInline
  }, [isWorkspaceStageFilePanelInline])

  const syncWorkspaceStageLayout = useCallback((): void => {
    const containerWidth = contentRef.current?.getBoundingClientRect().width ?? window.innerWidth
    const stageWidth = stagePaneRef.current?.getBoundingClientRect().width ?? 0
    const nextIsFilePanelInline = stageWidth >= MinimumInlineWorkspaceStageWidth

    setChatRailWidth((currentWidth) => {
      const nextWidth = clampWorkspaceStageChatRailWidth(currentWidth, containerWidth)
      chatRailWidthRef.current = nextWidth
      return nextWidth
    })
    setFilePanelWidth((currentWidth) => {
      const nextWidth = clampWorkspaceStageFilePanelWidth(
        currentWidth,
        stageWidth,
        nextIsFilePanelInline
      )
      filePanelWidthRef.current = nextWidth
      return nextWidth
    })
    isWorkspaceStageFilePanelInlineRef.current = nextIsFilePanelInline
    setIsWorkspaceStageFilePanelInline(nextIsFilePanelInline)
  }, [])

  useEffect(() => {
    syncWorkspaceStageLayout()

    const resizeObserver = window.ResizeObserver
      ? new window.ResizeObserver(() => syncWorkspaceStageLayout())
      : null

    if (contentRef.current) resizeObserver?.observe(contentRef.current)
    if (stagePaneRef.current) resizeObserver?.observe(stagePaneRef.current)

    window.addEventListener('resize', syncWorkspaceStageLayout)
    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', syncWorkspaceStageLayout)
    }
  }, [hasWorkspaceStage, syncWorkspaceStageLayout])

  useEffect(() => {
    syncWorkspaceStageLayout()
  }, [debugOpen, isWorkspaceStageExpanded, isWorkspaceStageOpen, syncWorkspaceStageLayout])

  const handleWorkspaceStageResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      event.preventDefault()

      const startX = event.clientX
      const startWidth = chatRailWidthRef.current
      const containerWidth = contentRef.current?.getBoundingClientRect().width ?? window.innerWidth
      const previousCursor = document.body.style.cursor
      const previousUserSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const nextWidth = clampWorkspaceStageChatRailWidth(
          startWidth + moveEvent.clientX - startX,
          containerWidth
        )
        chatRailWidthRef.current = nextWidth
        setChatRailWidth(nextWidth)
      }

      const handlePointerUp = (): void => {
        document.body.style.cursor = previousCursor
        document.body.style.userSelect = previousUserSelect
        document.removeEventListener('pointermove', handlePointerMove)
        document.removeEventListener('pointerup', handlePointerUp)
        document.removeEventListener('pointercancel', handlePointerUp)
      }

      document.addEventListener('pointermove', handlePointerMove)
      document.addEventListener('pointerup', handlePointerUp)
      document.addEventListener('pointercancel', handlePointerUp)
    },
    []
  )

  const handleWorkspaceFilePanelResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      event.preventDefault()

      const startX = event.clientX
      const startWidth = filePanelWidthRef.current
      const stageWidth = stagePaneRef.current?.getBoundingClientRect().width ?? window.innerWidth
      const isInline = isWorkspaceStageFilePanelInlineRef.current
      const previousCursor = document.body.style.cursor
      const previousUserSelect = document.body.style.userSelect
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'

      const handlePointerMove = (moveEvent: PointerEvent): void => {
        const nextWidth = clampWorkspaceStageFilePanelWidth(
          startWidth + moveEvent.clientX - startX,
          stageWidth,
          isInline
        )
        filePanelWidthRef.current = nextWidth
        setFilePanelWidth(nextWidth)
      }

      const handlePointerUp = (): void => {
        document.body.style.cursor = previousCursor
        document.body.style.userSelect = previousUserSelect
        document.removeEventListener('pointermove', handlePointerMove)
        document.removeEventListener('pointerup', handlePointerUp)
        document.removeEventListener('pointercancel', handlePointerUp)
      }

      document.addEventListener('pointermove', handlePointerMove)
      document.addEventListener('pointerup', handlePointerUp)
      document.addEventListener('pointercancel', handlePointerUp)
    },
    []
  )

  const toggleWorkspaceStageFilePanel = useCallback((): void => {
    setIsWorkspaceStageFilePanelOpen((current) => !current)
  }, [])

  const toggleWorkspaceStageOpen = useCallback((): void => {
    setIsWorkspaceStageOpen((current) => {
      if (current) setIsWorkspaceStageExpanded(false)
      return !current
    })
  }, [])

  const toggleWorkspaceStageExpanded = useCallback((): void => {
    setIsWorkspaceStageOpen(true)
    setIsWorkspaceStageExpanded((current) => !current)
  }, [])

  const handleWorkerThreadClose = useCallback(
    (threadId: string): void => {
      setClosedWorkerThreadIds((current) => {
        if (current.has(threadId)) return current

        const next = new Set(current)
        next.add(threadId)
        return next
      })

      if (threadId !== selectedWorkerThreadId) return

      const currentIndex = visibleWorkerThreads.findIndex((thread) => thread.threadId === threadId)
      const candidateThreads =
        currentIndex >= 0
          ? [
              ...visibleWorkerThreads.slice(currentIndex + 1),
              ...visibleWorkerThreads.slice(0, currentIndex),
            ]
          : visibleWorkerThreads
      const nextThread = candidateThreads.find((thread) => thread.threadId !== threadId) ?? null
      onSelectedWorkerThreadIdChange?.(nextThread?.threadId ?? null)
    },
    [onSelectedWorkerThreadIdChange, selectedWorkerThreadId, visibleWorkerThreads]
  )

  const toggleDebugPane = useCallback((): void => {
    onDebugOpenChange?.(!debugOpen)
  }, [debugOpen, onDebugOpenChange])

  const topBarControls = (
    <div className={styles.workspaceStageControls}>
      {hasWorkspaceStage && isWorkspaceStageOpen ? (
        <>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.workspaceStageControlButton}
            title={isWorkspaceStageExpanded ? 'Restore workspace stage' : 'Expand workspace stage'}
            label={isWorkspaceStageExpanded ? 'Restore workspace stage' : 'Expand workspace stage'}
            data-active={isWorkspaceStageExpanded ? 'true' : 'false'}
            onClick={toggleWorkspaceStageExpanded}
          >
            {isWorkspaceStageExpanded ? <CornersInIcon size={18} /> : <CornersOutIcon size={18} />}
          </IconButton>
          {!isWorkerThreadPaneActive && hasProjectStage ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              className={styles.workspaceStageControlButton}
              title="Toggle file tree"
              label="Toggle file tree"
              data-active={isWorkspaceStageFilePanelOpen ? 'true' : 'false'}
              onClick={toggleWorkspaceStageFilePanel}
            >
              <FolderIcon size={18} weight="duotone" />
            </IconButton>
          ) : null}
        </>
      ) : null}
      <IconButton
        variant="ghost"
        size="icon-sm"
        className={styles.workspaceStageControlButton}
        title={isWorkspaceStageOpen ? 'Hide workspace stage' : 'Show workspace stage'}
        label={isWorkspaceStageOpen ? 'Hide workspace stage' : 'Show workspace stage'}
        disabled={!hasWorkspaceStage}
        data-active={hasWorkspaceStage && isWorkspaceStageOpen ? 'true' : 'false'}
        onClick={toggleWorkspaceStageOpen}
      >
        <SidebarSimpleIcon size={18} />
      </IconButton>
      {debugFeaturesEnabled && onDebugOpenChange ? (
        <IconButton
          variant="ghost"
          size="icon-sm"
          className={styles.workspaceStageControlButton}
          title={debugOpen ? 'Hide debug panel' : 'Show debug panel'}
          label={debugOpen ? 'Hide debug panel' : 'Show debug panel'}
          data-active={debugOpen ? 'true' : 'false'}
          onClick={toggleDebugPane}
        >
          <WrenchIcon size={18} weight="bold" />
        </IconButton>
      ) : null}
    </div>
  )

  return (
    <section className={styles.root}>
      {topBarControlsHost ? createPortal(topBarControls, topBarControlsHost) : null}
      <div
        ref={contentRef}
        className={styles.content}
        data-has-stage={hasWorkspaceStage ? 'true' : 'false'}
        data-workspace-stage-expanded={isWorkspaceStageExpanded ? 'true' : 'false'}
        data-workspace-stage-open={isWorkspaceStageOpen ? 'true' : 'false'}
        style={contentStyle}
      >
        <div className={styles.chatRail}>{chatRail}</div>
        {hasWorkspaceStage ? (
          <>
            <div
              className={styles.workspaceStageSplitter}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize workspace stage panes"
              onPointerDown={handleWorkspaceStageResizePointerDown}
            >
              <span className={styles.workspaceStageSplitterBar} />
            </div>
            <div ref={stagePaneRef} className={styles.stagePane}>
              <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                {isWorkerThreadPaneActive ? (
                  <LazyChatWorkerThreadStage
                    threads={visibleWorkerThreads}
                    selectedThreadId={selectedWorkerThread.threadId}
                    sessionId={sessionId}
                    activeWorkspaceRoot={workspaceRootPath}
                    workspaceRoots={workspaceRoots}
                    onCloseThread={handleWorkerThreadClose}
                    onSelectThread={(threadId) => onSelectedWorkerThreadIdChange?.(threadId)}
                    onOpenBrowserLink={onOpenBrowserLink}
                    onOpenFileChange={onOpenFileChange ?? stageFileActions.onOpenFileChange}
                    onReviewFileChanges={
                      onReviewFileChanges ?? stageFileActions.onReviewFileChanges
                    }
                  />
                ) : workspaceRootPath ? (
                  <LazyChatWorkspaceWorkbenchStage
                    workspaceRootPath={workspaceRootPath}
                    activeWorkspacePath={activeWorkspacePath}
                    requestedFileChangeEntry={pendingFileChangeEntry}
                    requestedReviewFileChangeEntries={pendingReviewFileChangeEntries}
                    requestedWorkspacePath={requestedWorkspacePath}
                    embeddedChrome={{
                      filePanelWidth,
                      isFilePanelInline: isWorkspaceStageFilePanelInline,
                      isFilePanelOpen: isWorkspaceStageFilePanelOpen,
                      onFilePanelResizePointerDown: handleWorkspaceFilePanelResizePointerDown,
                    }}
                    sessionChangeEntries={sessionChangeEntries}
                    onFileActionsChange={setStageFileActions}
                    onRequestedFileChangeConsumed={() => setPendingFileChangeEntry(null)}
                    onRequestedReviewFileChangesConsumed={() =>
                      setPendingReviewFileChangeEntries(null)
                    }
                    onRequestedWorkspacePathConsumed={onRequestedWorkspacePathConsumed}
                  />
                ) : (
                  <LazyChatSystemWorkspaceStage
                    sessionId={sessionId}
                    requestedWorkspacePath={requestedSystemWorkspacePath}
                    onFileActionsChange={setStageFileActions}
                    onRequestedWorkspacePathConsumed={onRequestedSystemWorkspacePathConsumed}
                  />
                )}
              </Suspense>
            </div>
          </>
        ) : null}
      </div>
    </section>
  )
}
