import {
  type CSSProperties,
  lazy,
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
  DatabaseIcon,
  FileCodeIcon,
  FolderIcon,
  SidebarSimpleIcon,
  WrenchIcon,
} from '@phosphor-icons/react'

import type { ChatMessage, RecalledMemoryTrace, WorkspaceRootEntry } from '@velaros/core/types'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import {
  getWorkerThreadStatusLabel,
  resolveWorkerThreadSummaryTone,
} from '@components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import {
  findWorkerThreadReplacementForDispatchPlaceholder,
  groupWorkerThreadsByTranscriptAnchor,
  listWorkerThreadsFromTranscriptPlacement,
} from '@components/chat/conversation/worker-threads/workerThreadTimeline.pure'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import type { ChatWorkerThread } from '@hooks/chat'
import { usePointerResize } from '@hooks/ui/usePointerResize'
import { formatRecalledMemoryCardTitle } from '@utils/chat/memoryRecallPresentation.utils'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { resolveChatWorkspaceStageSessionChanges } from '@/features/chat/surfaces/chatWorkspaceStageSessionChanges'
import type { WorkbenchEditorPanelAuxiliaryTab } from '@/features/workbench/components/editor/EditorPanel'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const LazyChatWorkspaceWorkbenchStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatWorkspaceWorkbenchStage').then((module) => ({
    default: module.ChatWorkspaceWorkbenchStage,
  }))
)
const LazyChatMemoryRecallDetailPanel = lazy(async () =>
  import('@/features/chat/surfaces/ChatMemoryRecallDetailPanel').then((module) => ({
    default: module.ChatMemoryRecallDetailPanel,
  }))
)
const LazyChatSkillPreviewPanel = lazy(async () =>
  import('@/features/chat/surfaces/ChatSkillPreviewPanel').then((module) => ({
    default: module.ChatSkillPreviewPanel,
  }))
)
const LazyChatSystemWorkspaceStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatSystemWorkspaceStage').then((module) => ({
    default: module.ChatSystemWorkspaceStage,
  }))
)
const LazyWorkerThreadEditorPanel = lazy(async () =>
  import('@components/chat/conversation/worker-threads/WorkerThreadEditorPanel').then((module) => ({
    default: module.WorkerThreadEditorPanel,
  }))
)

const DefaultWorkspaceStageChatRailWidth = 560
const MinimumWorkspaceStageChatRailWidth = 352
const MaximumWorkspaceStageChatRailWidth = 720
const MinimumWorkspaceStageWorkbenchWidth = 420
const DefaultWorkspaceStageFilePanelWidth = 300
const MinimumWorkspaceStageFilePanelWidth = 220
const MaximumWorkspaceStageFilePanelWidth = 440
const MinimumInlineWorkspaceStageWidth = 920
const EmptyWorkerThreads: ChatWorkerThread[] = []
type WorkspaceStageResizablePane = 'stage' | 'file'

export interface ChatWorkspaceStageSkillPreview {
  id: string
  label: string
  description?: string
  content: string
}

interface WorkspaceStageResizeContext {
  containerWidth: number
  isFilePanelInline: boolean
  stageWidth: number
  startWidth: number
}

interface ChatWorkspaceStageAuxiliaryTabsInput {
  activeWorkspaceRoot?: LooseOptional<string>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onSelectedRecalledMemoryChange?: (memory: Nullable<RecalledMemoryTrace>) => void
  onSelectedWorkerThreadIdChange?: (threadId: Nullable<string>) => void
  activeAuxiliaryTabId: Nullable<string>
  onActiveAuxiliaryTabIdChange: (tabId: Nullable<string>) => void
  openedRecalledMemories: RecalledMemoryTrace[]
  openedSkillPreviews: ChatWorkspaceStageSkillPreview[]
  sessionId: string
  stageFileActions: ChatWorkspaceStageFileActions
  t: ReturnType<typeof useI18n>['t']
  visibleWorkerThreads: ChatWorkerThread[]
  workspaceRoots?: WorkspaceRootEntry[]
  onCloseRecalledMemory: (memory: RecalledMemoryTrace) => void
  onCloseSkillPreview: (skill: ChatWorkspaceStageSkillPreview) => void
  onCloseWorkerThread: (threadId: string) => void
}

function buildWorkerThreadTabId(threadId: string): string {
  return `worker-thread:${threadId}`
}

function buildMemoryRecallTabId(memory: RecalledMemoryTrace): string {
  return `memory:${memory.sourceRole}:${memory.id}`
}

function buildSkillPreviewTabId(skill: Pick<ChatWorkspaceStageSkillPreview, 'id'>): string {
  return `skill:${skill.id}`
}

function getRecalledMemorySourceRoleLabel(
  sourceRole: RecalledMemoryTrace['sourceRole'],
  t: ReturnType<typeof useI18n>['t']
): string {
  switch (sourceRole) {
    case 'project':
      return t('chat.recalledMemorySourceProject')
    case 'task':
      return t('chat.recalledMemorySourceTask')
    case 'session':
      return t('chat.recalledMemorySourceSession')
  }
}

function buildChatWorkspaceStageAuxiliaryTabs({
  activeWorkspaceRoot,
  onCloseRecalledMemory,
  onCloseSkillPreview,
  onCloseWorkerThread,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  activeAuxiliaryTabId,
  onActiveAuxiliaryTabIdChange,
  onSelectedRecalledMemoryChange,
  onSelectedWorkerThreadIdChange,
  openedRecalledMemories,
  openedSkillPreviews,
  sessionId,
  stageFileActions,
  t,
  visibleWorkerThreads,
  workspaceRoots,
}: ChatWorkspaceStageAuxiliaryTabsInput): WorkbenchEditorPanelAuxiliaryTab[] {
  const workerThreadTabs = visibleWorkerThreads.map((thread, index) => {
    const workerThreadTabId = buildWorkerThreadTabId(thread.threadId)
    const tabLabel = formatWorkerThreadDisplayName(thread, index, t)
    const statusLabel = getWorkerThreadStatusLabel(thread, t)
    const isRunning = resolveWorkerThreadSummaryTone(thread) === 'running'

    return {
      id: workerThreadTabId,
      title: t('chat.workerThreadActivityLabel', {
        name: tabLabel,
        status: statusLabel,
      }),
      label: tabLabel,
      icon: isRunning ? (
        <span className={styles.workerThreadStageTabDot} aria-hidden="true" />
      ) : null,
      active: activeAuxiliaryTabId === workerThreadTabId,
      kind: 'worker-thread',
      onSelect: () => {
        onActiveAuxiliaryTabIdChange(workerThreadTabId)
        onSelectedWorkerThreadIdChange?.(thread.threadId)
      },
      onClose: () => onCloseWorkerThread(thread.threadId),
      content: (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <LazyWorkerThreadEditorPanel
            thread={thread}
            sessionId={sessionId}
            activeWorkspaceRoot={activeWorkspaceRoot}
            workspaceRoots={workspaceRoots}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange ?? stageFileActions.onOpenFileChange}
            onReviewFileChanges={onReviewFileChanges ?? stageFileActions.onReviewFileChanges}
          />
        </Suspense>
      ),
    }
  })

  const memoryTabs = openedRecalledMemories.map((memory) => {
    const sourceRoleLabel = getRecalledMemorySourceRoleLabel(memory.sourceRole, t)
    const memoryTitle = formatRecalledMemoryCardTitle(memory.title, sourceRoleLabel)
    const memoryTabId = buildMemoryRecallTabId(memory)

    return {
      id: memoryTabId,
      title: memoryTitle,
      label: memoryTitle,
      icon: <DatabaseIcon size={14} weight="duotone" />,
      active: activeAuxiliaryTabId === memoryTabId,
      kind: 'memory',
      onSelect: () => {
        onActiveAuxiliaryTabIdChange(memoryTabId)
        onSelectedRecalledMemoryChange?.(memory)
      },
      onClose: () => onCloseRecalledMemory(memory),
      content: (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <LazyChatMemoryRecallDetailPanel memory={memory} />
        </Suspense>
      ),
    }
  })

  const skillTabs = openedSkillPreviews.map((skill) => {
    const skillTabId = buildSkillPreviewTabId(skill)

    return {
      id: skillTabId,
      title: skill.label,
      label: skill.label,
      icon: <FileCodeIcon size={14} weight="duotone" />,
      active: activeAuxiliaryTabId === skillTabId,
      kind: 'skill',
      onSelect: () => onActiveAuxiliaryTabIdChange(skillTabId),
      onClose: () => onCloseSkillPreview(skill),
      content: (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <LazyChatSkillPreviewPanel skill={skill} />
        </Suspense>
      ),
    }
  })

  return [...workerThreadTabs, ...memoryTabs, ...skillTabs]
}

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
  requestedSkillPreview?: LooseOptional<ChatWorkspaceStageSkillPreview>
  selectedRecalledMemory?: LooseOptional<RecalledMemoryTrace>
  sessionId: string
  selectedWorkerThreadId?: LooseOptional<string>
  workerThreadOpenRequestKey?: number
  workerThreads?: ChatWorkerThread[]
  workspaceRoots?: WorkspaceRootEntry[]
  workspaceRootPath?: LooseOptional<string>
  onDebugOpenChange?: (open: boolean) => void
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onRequestedSystemWorkspacePathConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  onSelectedRecalledMemoryChange?: (memory: Nullable<RecalledMemoryTrace>) => void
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
  onSelectedRecalledMemoryChange,
  onSelectedWorkerThreadIdChange,
  requestedWorkspacePath = null,
  requestedSystemWorkspacePath = null,
  requestedSkillPreview = null,
  selectedRecalledMemory = null,
  selectedWorkerThreadId = null,
  sessionId,
  workerThreadOpenRequestKey = 0,
  workerThreads = EmptyWorkerThreads,
  workspaceRoots,
  workspaceRootPath = null,
}: ChatWorkspaceStageChromeProps): ReactElement {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { t } = useI18n()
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
  const [workspaceStageHasEditorTabs, setWorkspaceStageHasEditorTabs] = useState(false)
  const [closedWorkerThreadIds, setClosedWorkerThreadIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [openedWorkspaceStageWorkerThreadIds, setOpenedWorkspaceStageWorkerThreadIds] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [openedWorkspaceStageMemories, setOpenedWorkspaceStageMemories] = useState<
    RecalledMemoryTrace[]
  >([])
  const [openedWorkspaceStageSkillPreviews, setOpenedWorkspaceStageSkillPreviews] = useState<
    ChatWorkspaceStageSkillPreview[]
  >([])
  const [pendingFileChangeEntry, setPendingFileChangeEntry] =
    useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [pendingReviewFileChangeEntries, setPendingReviewFileChangeEntries] =
    useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const [activeWorkspaceStageAuxiliaryTabId, setActiveWorkspaceStageAuxiliaryTabId] =
    useState<Nullable<string>>(null)
  const chatRailWidthRef = useRef(chatRailWidth)
  const filePanelWidthRef = useRef(filePanelWidth)
  const isWorkspaceStageFilePanelInlineRef = useRef(isWorkspaceStageFilePanelInline)
  const workspaceStageHadVisibleContentRef = useRef(false)
  const selectedWorkerThreadAutoOpenRef = useRef<Nullable<string>>(null)
  const selectedWorkerThreadOpenRequestKeyRef = useRef(workerThreadOpenRequestKey)
  const hasProjectStage = !!workspaceRootPath
  const hasSystemFileStage = isSystemWorkspaceActive
  const stageWorkerThreadPlacement = useMemo(
    () => groupWorkerThreadsByTranscriptAnchor(messages, workerThreads),
    [messages, workerThreads]
  )
  const stageWorkerThreads = useMemo(
    () => listWorkerThreadsFromTranscriptPlacement(stageWorkerThreadPlacement),
    [stageWorkerThreadPlacement]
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
    ? toNullable(stageWorkerThreads.find((thread) => thread.threadId === selectedWorkerThreadId))
    : null
  const workspaceStageWorkerThreads = useMemo(
    () =>
      stageWorkerThreads.filter((thread) =>
        openedWorkspaceStageWorkerThreadIds.has(thread.threadId)
      ),
    [openedWorkspaceStageWorkerThreadIds, stageWorkerThreads]
  )
  const workspaceStageAuxiliaryTabIds = useMemo(
    () => [
      ...workspaceStageWorkerThreads.map((thread) => buildWorkerThreadTabId(thread.threadId)),
      ...openedWorkspaceStageMemories.map((memory) => buildMemoryRecallTabId(memory)),
      ...openedWorkspaceStageSkillPreviews.map((skill) => buildSkillPreviewTabId(skill)),
    ],
    [openedWorkspaceStageMemories, openedWorkspaceStageSkillPreviews, workspaceStageWorkerThreads]
  )
  const resolveNextWorkspaceStageAuxiliaryTabId = useCallback(
    (closedTabId: string): Nullable<string> => {
      const closedIndex = workspaceStageAuxiliaryTabIds.indexOf(closedTabId)
      const remainingTabIds = workspaceStageAuxiliaryTabIds.filter((tabId) => tabId !== closedTabId)

      if (remainingTabIds.isEmpty) return null
      if (closedIndex < 0) return toNullable(remainingTabIds[0])

      return toNullable(remainingTabIds[Math.min(closedIndex, remainingTabIds.length - 1)])
    },
    [workspaceStageAuxiliaryTabIds]
  )
  const openWorkspaceStageWorkerThread = useCallback(function openWorkspaceStageWorkerThread(
    threadId: string
  ): void {
    setOpenedWorkspaceStageWorkerThreadIds((current) => {
      if (current.has(threadId)) return current

      const next = new Set(current)
      next.add(threadId)
      return next
    })
    setClosedWorkerThreadIds((current) => {
      if (!current.has(threadId)) return current

      const next = new Set(current)
      next.delete(threadId)
      return next
    })
  }, [])
  const openWorkspaceStageMemory = useCallback(function openWorkspaceStageMemory(
    memory: RecalledMemoryTrace
  ): void {
    const memoryTabId = buildMemoryRecallTabId(memory)

    setOpenedWorkspaceStageMemories((current) => {
      const existingIndex = current.findIndex(
        (item) => buildMemoryRecallTabId(item) === memoryTabId
      )
      if (existingIndex < 0) return [...current, memory]
      if (current[existingIndex] === memory) return current

      const next = [...current]
      next[existingIndex] = memory
      return next
    })
  }, [])
  const openWorkspaceStageSkillPreview = useCallback(function openWorkspaceStageSkillPreview(
    skill: ChatWorkspaceStageSkillPreview
  ): void {
    const skillTabId = buildSkillPreviewTabId(skill)

    setOpenedWorkspaceStageSkillPreviews((current) => {
      const existingIndex = current.findIndex((item) => buildSkillPreviewTabId(item) === skillTabId)
      if (existingIndex < 0) return [...current, skill]
      if (current[existingIndex] === skill) return current

      const next = [...current]
      next[existingIndex] = skill
      return next
    })
  }, [])
  const deactivateWorkspaceStageAuxiliaryTab = useCallback((): void => {
    setActiveWorkspaceStageAuxiliaryTabId(null)
  }, [])
  const handleSkillPreviewClose = useCallback(
    (skill: ChatWorkspaceStageSkillPreview): void => {
      const closedTabId = buildSkillPreviewTabId(skill)
      const nextActiveTabId = resolveNextWorkspaceStageAuxiliaryTabId(closedTabId)

      setOpenedWorkspaceStageSkillPreviews((current) =>
        current.filter((item) => buildSkillPreviewTabId(item) !== closedTabId)
      )
      setActiveWorkspaceStageAuxiliaryTabId((current) =>
        current === closedTabId ? nextActiveTabId : current
      )
    },
    [resolveNextWorkspaceStageAuxiliaryTabId]
  )
  const handleRecalledMemoryClose = useCallback(
    (memory: RecalledMemoryTrace): void => {
      const closedTabId = buildMemoryRecallTabId(memory)
      const nextActiveTabId = resolveNextWorkspaceStageAuxiliaryTabId(closedTabId)

      setOpenedWorkspaceStageMemories((current) =>
        current.filter((item) => buildMemoryRecallTabId(item) !== closedTabId)
      )
      setActiveWorkspaceStageAuxiliaryTabId((current) =>
        current === closedTabId ? nextActiveTabId : current
      )

      if (
        selectedRecalledMemory &&
        buildMemoryRecallTabId(selectedRecalledMemory) === closedTabId
      ) {
        onSelectedRecalledMemoryChange?.(null)
      }
    },
    [
      onSelectedRecalledMemoryChange,
      resolveNextWorkspaceStageAuxiliaryTabId,
      selectedRecalledMemory,
    ]
  )
  const handleWorkerThreadClose = useCallback(
    (threadId: string): void => {
      const closedTabId = buildWorkerThreadTabId(threadId)
      const nextActiveTabId = resolveNextWorkspaceStageAuxiliaryTabId(closedTabId)
      setClosedWorkerThreadIds((current) => {
        if (current.has(threadId)) return current

        const next = new Set(current)
        next.add(threadId)
        return next
      })
      setOpenedWorkspaceStageWorkerThreadIds((current) => {
        if (!current.has(threadId)) return current

        const next = new Set(current)
        next.delete(threadId)
        return next
      })
      setActiveWorkspaceStageAuxiliaryTabId((current) =>
        current === closedTabId ? nextActiveTabId : current
      )

      if (threadId === selectedWorkerThreadId) {
        const nextWorkerThreadId = nextActiveTabId?.startsWith('worker-thread:')
          ? nextActiveTabId.slice('worker-thread:'.length)
          : null
        onSelectedWorkerThreadIdChange?.(nextWorkerThreadId)
      }
    },
    [
      onSelectedWorkerThreadIdChange,
      resolveNextWorkspaceStageAuxiliaryTabId,
      selectedWorkerThreadId,
    ]
  )
  const workspaceStageAuxiliaryTabs = useMemo(
    () =>
      buildChatWorkspaceStageAuxiliaryTabs({
        activeWorkspaceRoot: workspaceRootPath,
        onCloseRecalledMemory: handleRecalledMemoryClose,
        onCloseSkillPreview: handleSkillPreviewClose,
        onCloseWorkerThread: handleWorkerThreadClose,
        onOpenBrowserLink,
        onOpenFileChange,
        onReviewFileChanges,
        activeAuxiliaryTabId: activeWorkspaceStageAuxiliaryTabId,
        onActiveAuxiliaryTabIdChange: setActiveWorkspaceStageAuxiliaryTabId,
        onSelectedRecalledMemoryChange,
        onSelectedWorkerThreadIdChange,
        openedRecalledMemories: openedWorkspaceStageMemories,
        openedSkillPreviews: openedWorkspaceStageSkillPreviews,
        sessionId,
        stageFileActions,
        t,
        visibleWorkerThreads: workspaceStageWorkerThreads,
        workspaceRoots,
      }),
    [
      activeWorkspaceStageAuxiliaryTabId,
      handleRecalledMemoryClose,
      handleSkillPreviewClose,
      handleWorkerThreadClose,
      onOpenBrowserLink,
      onOpenFileChange,
      onReviewFileChanges,
      onSelectedRecalledMemoryChange,
      onSelectedWorkerThreadIdChange,
      openedWorkspaceStageMemories,
      openedWorkspaceStageSkillPreviews,
      sessionId,
      stageFileActions,
      t,
      workspaceStageWorkerThreads,
      workspaceRootPath,
      workspaceRoots,
    ]
  )
  const hasWorkspaceStageControls =
    hasProjectStage || hasSystemFileStage || workspaceStageAuxiliaryTabs.length > 0
  const hasWorkspaceStage = hasWorkspaceStageControls
  const hasRequestedWorkspaceStagePath =
    !!requestedWorkspacePath?.trim() || !!requestedSystemWorkspacePath?.trim()
  const workspaceStageHasPendingEditorTabs =
    hasRequestedWorkspaceStagePath ||
    !!pendingFileChangeEntry ||
    !!pendingReviewFileChangeEntries?.length ||
    workspaceStageAuxiliaryTabs.length > 0
  const workspaceStageHasVisibleContent =
    workspaceStageHasEditorTabs || workspaceStageHasPendingEditorTabs
  const activeWorkspacePath = requestedWorkspacePath
  const sessionChangeEntries = resolveChatWorkspaceStageSessionChanges(messages)
  const contentStyle = optionalWhen(hasWorkspaceStage, {
    '--chat-workspace-rail-width': `${chatRailWidth}px`,
  } as CSSProperties)

  const openWorkspaceStage = useCallback(
    (options: { revealProjectFiles?: boolean } = {}): void => {
      setIsWorkspaceStageOpen(true)
      if (options.revealProjectFiles && hasProjectStage) {
        setIsWorkspaceStageFilePanelOpen(true)
      }
    },
    [hasProjectStage]
  )

  const revealWorkspaceStageProjectFiles = useCallback(
    function revealWorkspaceStageProjectFiles(): void {
      openWorkspaceStage({ revealProjectFiles: true })
    },
    [openWorkspaceStage]
  )

  const handleChatRailFileChangeOpen = useCallback(
    (entry: FileChangeSummaryListEntry): void => {
      deactivateWorkspaceStageAuxiliaryTab()
      openWorkspaceStage()
      setIsWorkspaceStageExpanded(false)
      setPendingReviewFileChangeEntries(null)
      setPendingFileChangeEntry(entry)
    },
    [deactivateWorkspaceStageAuxiliaryTab, openWorkspaceStage]
  )

  const handleChatRailFileChangesReview = useCallback(
    (entries: FileChangeSummaryListEntry[]): void => {
      deactivateWorkspaceStageAuxiliaryTab()
      openWorkspaceStage()
      setIsWorkspaceStageExpanded(false)
      setPendingFileChangeEntry(null)
      setPendingReviewFileChangeEntries(entries)
    },
    [deactivateWorkspaceStageAuxiliaryTab, openWorkspaceStage]
  )

  const chatRailFileActions: ChatWorkspaceStageFileActions = {
    ...stageFileActions,
    onOpenFileChange: handleChatRailFileChangeOpen,
    onReviewFileChanges: handleChatRailFileChangesReview,
  }
  const chatRail = isFunction(children) ? children(chatRailFileActions) : children

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(ChatWorkspaceStageTopBarControlsId))
  }, [])

  useEffect(() => {
    if (!hasRequestedWorkspaceStagePath) return

    deactivateWorkspaceStageAuxiliaryTab()
    openWorkspaceStage()
  }, [deactivateWorkspaceStageAuxiliaryTab, hasRequestedWorkspaceStagePath, openWorkspaceStage])

  useEffect(() => {
    if (!selectedRecalledMemory) return

    openWorkspaceStageMemory(selectedRecalledMemory)
    setActiveWorkspaceStageAuxiliaryTabId(buildMemoryRecallTabId(selectedRecalledMemory))
    openWorkspaceStage()
    setIsWorkspaceStageExpanded(false)
  }, [openWorkspaceStage, openWorkspaceStageMemory, selectedRecalledMemory])

  useEffect(() => {
    if (!requestedSkillPreview) return

    openWorkspaceStageSkillPreview(requestedSkillPreview)
    setActiveWorkspaceStageAuxiliaryTabId(buildSkillPreviewTabId(requestedSkillPreview))
    openWorkspaceStage()
    setIsWorkspaceStageExpanded(false)
  }, [openWorkspaceStage, openWorkspaceStageSkillPreview, requestedSkillPreview])

  useEffect(() => {
    if (!activeWorkspaceStageAuxiliaryTabId) return
    if (workspaceStageAuxiliaryTabIds.includes(activeWorkspaceStageAuxiliaryTabId)) return

    setActiveWorkspaceStageAuxiliaryTabId(null)
  }, [activeWorkspaceStageAuxiliaryTabId, workspaceStageAuxiliaryTabIds])

  useEffect(() => {
    if (!isWorkspaceStageOpen) {
      workspaceStageHadVisibleContentRef.current = false
      return
    }
    if (!hasWorkspaceStage) {
      workspaceStageHadVisibleContentRef.current = false
      return
    }
    if (workspaceStageHasVisibleContent) {
      workspaceStageHadVisibleContentRef.current = true
      return
    }
    if (!workspaceStageHadVisibleContentRef.current) return

    workspaceStageHadVisibleContentRef.current = false
    setIsWorkspaceStageOpen(false)
    setIsWorkspaceStageExpanded(false)
  }, [hasWorkspaceStage, isWorkspaceStageOpen, workspaceStageHasVisibleContent])

  useEffect(() => {
    if (!selectedWorkerThreadId) {
      selectedWorkerThreadAutoOpenRef.current = null
      selectedWorkerThreadOpenRequestKeyRef.current = workerThreadOpenRequestKey
      return
    }

    if (!selectedWorkerThread) {
      const replacementThread = selectedWorkerThreadId.startsWith('dispatch:')
        ? (findWorkerThreadReplacementForDispatchPlaceholder(
            stageWorkerThreadPlacement,
            selectedWorkerThreadId
          ) ?? toNullable(visibleWorkerThreads[0]))
        : null
      if (replacementThread) {
        onSelectedWorkerThreadIdChange?.(replacementThread.threadId)
        return
      }

      onSelectedWorkerThreadIdChange?.(null)
      selectedWorkerThreadAutoOpenRef.current = null
      selectedWorkerThreadOpenRequestKeyRef.current = workerThreadOpenRequestKey
      return
    }

    const isRepeatedSelectedWorkerThreadOpenRequest =
      selectedWorkerThreadAutoOpenRef.current === selectedWorkerThreadId &&
      selectedWorkerThreadOpenRequestKeyRef.current === workerThreadOpenRequestKey
    if (isRepeatedSelectedWorkerThreadOpenRequest) return

    openWorkspaceStageWorkerThread(selectedWorkerThreadId)
    openWorkspaceStage()
    setIsWorkspaceStageExpanded(false)
    setActiveWorkspaceStageAuxiliaryTabId(buildWorkerThreadTabId(selectedWorkerThreadId))
    selectedWorkerThreadAutoOpenRef.current = selectedWorkerThreadId
    selectedWorkerThreadOpenRequestKeyRef.current = workerThreadOpenRequestKey
  }, [
    onSelectedWorkerThreadIdChange,
    openWorkspaceStage,
    openWorkspaceStageWorkerThread,
    selectedWorkerThread,
    selectedWorkerThreadId,
    stageWorkerThreadPlacement,
    visibleWorkerThreads,
    workerThreadOpenRequestKey,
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

  const beginWorkspaceStageResize = usePointerResize<
    WorkspaceStageResizablePane,
    WorkspaceStageResizeContext
  >({
    cursor: 'col-resize',
    onResizeStart: (pane) => ({
      containerWidth: contentRef.current?.getBoundingClientRect().width ?? window.innerWidth,
      isFilePanelInline: isWorkspaceStageFilePanelInlineRef.current,
      stageWidth: stagePaneRef.current?.getBoundingClientRect().width ?? window.innerWidth,
      startWidth: pane === 'stage' ? chatRailWidthRef.current : filePanelWidthRef.current,
    }),
    onResize: (pane, move, context) => {
      if (pane === 'stage') {
        const nextWidth = clampWorkspaceStageChatRailWidth(
          context.startWidth + move.deltaX,
          context.containerWidth
        )
        chatRailWidthRef.current = nextWidth
        setChatRailWidth(nextWidth)
        return
      }

      const nextWidth = clampWorkspaceStageFilePanelWidth(
        context.startWidth + move.deltaX,
        context.stageWidth,
        context.isFilePanelInline
      )
      filePanelWidthRef.current = nextWidth
      setFilePanelWidth(nextWidth)
    },
  })

  const handleWorkspaceStageResizePointerDown = useCallback(
    (event: Parameters<typeof beginWorkspaceStageResize>[1]): void => {
      beginWorkspaceStageResize('stage', event)
    },
    [beginWorkspaceStageResize]
  )

  const handleWorkspaceFilePanelResizePointerDown = useCallback(
    (event: Parameters<typeof beginWorkspaceStageResize>[1]): void => {
      beginWorkspaceStageResize('file', event)
    },
    [beginWorkspaceStageResize]
  )

  const toggleWorkspaceStageFilePanel = useCallback((): void => {
    if (!isWorkspaceStageFilePanelOpen) {
      revealWorkspaceStageProjectFiles()
      return
    }

    setIsWorkspaceStageFilePanelOpen(false)
  }, [isWorkspaceStageFilePanelOpen, revealWorkspaceStageProjectFiles])

  const toggleWorkspaceStageOpen = useCallback((): void => {
    if (isWorkspaceStageOpen) {
      setIsWorkspaceStageExpanded(false)
      setIsWorkspaceStageOpen(false)
      return
    }

    openWorkspaceStage()
  }, [isWorkspaceStageOpen, openWorkspaceStage])

  const toggleWorkspaceStageExpanded = useCallback((): void => {
    openWorkspaceStage()
    setIsWorkspaceStageExpanded((current) => !current)
  }, [openWorkspaceStage])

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
          {hasProjectStage ? (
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
              className={styles.workspaceStageResizeHandle}
              data-chat-workspace-stage-splitter="true"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize workspace stage panes"
              onPointerDown={handleWorkspaceStageResizePointerDown}
            />
            <div ref={stagePaneRef} className={styles.stagePane}>
              <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                {workspaceRootPath ? (
                  <LazyChatWorkspaceWorkbenchStage
                    workspaceRootPath={workspaceRootPath}
                    activeWorkspacePath={activeWorkspacePath}
                    auxiliaryTabs={workspaceStageAuxiliaryTabs}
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
                    onStageHasEditorTabsChange={setWorkspaceStageHasEditorTabs}
                    onStageAuxiliaryTabsInactive={deactivateWorkspaceStageAuxiliaryTab}
                    onRequestedWorkspacePathConsumed={onRequestedWorkspacePathConsumed}
                  />
                ) : (
                  <LazyChatSystemWorkspaceStage
                    sessionId={sessionId}
                    auxiliaryTabs={workspaceStageAuxiliaryTabs}
                    requestedWorkspacePath={requestedSystemWorkspacePath}
                    onFileActionsChange={setStageFileActions}
                    onStageHasEditorTabsChange={setWorkspaceStageHasEditorTabs}
                    onStageAuxiliaryTabsInactive={deactivateWorkspaceStageAuxiliaryTab}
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
