// 共用工作台外壳：聊天列、资源模块舞台、worker 页签及舞台控制；不持有执行状态。
//
// ## 组织（三块，各自独立，读的顺序）
//  1. **面板注册与投影**（`buildChatWorkspaceStageSidePanelContributions` → `resolveVisibleShellContributions`
//     → `projectShellSidePanelsToAuxiliaryTabs`）：worker 线程页签走注册表的排序与错误边界；选中/关闭由
//     投影统一挂上，**不写在页签对象里**。
//  2. **尺寸与拖拽**（`useWorkbenchStageLayout`）：
//     聊天列宽与文件面板宽两根轴，各自 clamp，随容器 ResizeObserver 重算。
//  3. **贡献点装配**（`buildProjectStageActionContributions`）：右上按钮区经 portal 投进 App 的宿主 div。
//
// ## 关键不变量（改这些会破什么）
//  - **可见性求值不能自指**：`sidePanelConditionContext.stageVisible` 只算项目区/系统文件区/已登记页签，
//    否则「面板的 when 依赖舞台可见，而舞台可见性又取决于有没有面板」成环。
//  - **`workspaceStageSidePanelContributions` 的依赖表列的是 context 的字段而不是 context 对象**：
//    该对象每次渲染都是新引用，挂对象会让 memo 恒失效。加字段时记得同步这张表。
//  - **自动关闭是一次性边沿**（`workspaceStageHadVisibleContentRef`）：舞台只在「曾经有内容 → 现在没内容」
//    这一次跳变时自动收起；不是「没内容就收起」。否则用户手动打开的空舞台会被立刻关掉。
//  - **尺寸所有权**：聊天列和文件栏的宽度及指针生命周期统一交给 useWorkbenchStageLayout。
//  - **面板 id 即分派键**：`worker-thread:` 前缀决定关闭走 worker 线程的 opened/closed 两个集合。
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
import { RobotIcon } from '@phosphor-icons/react/dist/csr/Robot'
import type { ProjectRootEntry } from '@velaros/ipc'

import {
  type ConversationWorkerThread,
  type FileChangeSummaryListEntry,
  groupWorkerThreadsByTranscriptAnchor,
  listWorkerThreadsFromTranscriptPlacement,
} from '@velaros-ai/ui/conversation'
import { isEmpty, isFunction, optionalWhen, toNullable } from '@velaros-ai/velaros/core'

import { type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getWorkerThreadStatusLabel,
  resolveWorkerThreadSummaryTone,
} from '@/components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import {
  type ChatWorkspaceStageFileActions,
  EmptyChatWorkspaceStageFileActions,
} from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { buildProjectStageActionContributions } from '@/features/shell/contributions/builtinShellContributions'
import {
  defineShellSidePanelContribution,
  resolveVisibleShellContributions,
  type ShellContributionConditionContext,
  type ShellSidePanelContribution,
} from '@/features/shell/contributions/shellContributionRegistry'
import { ShellActionBar } from '@/features/shell/contributions/ShellContributionSurfaces'
import { projectShellSidePanelsToAuxiliaryTabs } from '@/features/shell/contributions/shellSidePanelProjection'
import { useWorkbenchStageLayout } from '@/features/workbench/useWorkbenchStageLayout'
import type { WorkbenchStageModule } from '@/features/workbench/WorkbenchStageModule'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { type ChatMessage, type ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { useI18n } from '@/i18n/core/I18nContext'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessagesForUi,
} from '@/runtime/conversation/projectProductConversationForUi'
import { formatWorkerThreadDisplayName } from '@/utils/chat/workerThreadDisplay.utils'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const LazyChatProjectWorkspaceStage = lazy(async () =>
  import('@/features/project/ChatProjectWorkspaceStage').then((module) => ({
    default: module.ChatProjectWorkspaceStage,
  }))
)
const LazyChatSystemWorkspaceStage = lazy(async () =>
  import('@/features/ChatSystemWorkspaceStage').then((module) => ({
    default: module.ChatSystemWorkspaceStage,
  }))
)
const LazyWorkerThreadEditorPanel = lazy(async () =>
  import('@/components/chat/conversation/worker-threads/WorkerThreadEditorPanel').then(
    (module) => ({
      default: module.WorkerThreadEditorPanel,
    })
  )
)

const EmptyWorkerThreads: ChatWorkerThread[] = []

interface ChatWorkspaceStageSidePanelContributionsInput {
  activeProjectRoot?: LooseOptional<string>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  sessionId: string
  stageFileActions: ChatWorkspaceStageFileActions
  t: ReturnType<typeof useI18n>['t']
  visibleWorkerThreads: ConversationWorkerThread[]
  projectRoots?: ProjectRootEntry[]
}

const WorkerThreadPanelIdPrefix = 'worker-thread:'

function buildWorkerThreadTabId(threadId: string): string {
  return `${WorkerThreadPanelIdPrefix}${threadId}`
}

/** 面板 id → worker 线程 id；不是 worker 面板返回 null。 */
function readWorkerThreadIdFromPanelId(panelId: Nullable<string>): Nullable<string> {
  if (!panelId?.startsWith(WorkerThreadPanelIdPrefix)) return null

  return panelId.slice(WorkerThreadPanelIdPrefix.length)
}

/**
 * 辅助页签（worker 线程）→ **右侧栏注册项**。
 *
 * 选中 / 关闭这类**交互接线**不写死在每个页签对象里，而是由注册表投影
 * （`projectShellSidePanelsToAuxiliaryTabs`）统一挂上。
 *
 * 内容页签（file / diff / preview）**明确不迁**：那是查看器的内核形状，不是贡献点。
 */
function buildChatWorkspaceStageSidePanelContributions({
  activeProjectRoot,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  sessionId,
  stageFileActions,
  t,
  visibleWorkerThreads,
  projectRoots,
}: ChatWorkspaceStageSidePanelContributionsInput): readonly ShellSidePanelContribution[] {
  return visibleWorkerThreads.map((thread, index) => {
    const tabLabel = formatWorkerThreadDisplayName(thread, index, t)
    const statusLabel = getWorkerThreadStatusLabel(thread, t)
    const isRunning = resolveWorkerThreadSummaryTone(thread) === 'running'

    return defineShellSidePanelContribution({
      id: buildWorkerThreadTabId(thread.threadId),
      order: 100 + index,
      title: t('chat.workerThreadActivityLabel', {
        name: tabLabel,
        status: statusLabel,
      }),
      label: tabLabel,
      icon: (
        <span
          className={styles.workerThreadStageTabIcon}
          data-running={isRunning}
          aria-hidden="true"
        >
          <RobotIcon size={14} />
        </span>
      ),
      render: () => (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <LazyWorkerThreadEditorPanel
            thread={thread}
            sessionId={sessionId}
            activeProjectRoot={activeProjectRoot}
            projectRoots={projectRoots}
            onOpenBrowserLink={onOpenBrowserLink}
            onOpenFileChange={onOpenFileChange ?? stageFileActions.onOpenFileChange}
            onReviewFileChanges={onReviewFileChanges ?? stageFileActions.onReviewFileChanges}
          />
        </Suspense>
      ),
    })
  })
}

type ChatWorkspaceStageChromeChildren =
  ReactNode | ((actions: ChatWorkspaceStageFileActions) => ReactNode)

interface ChatWorkspaceStageChromeProps {
  activeWorkspaceSpace: WorkspaceSpaceKindValue
  children: ChatWorkspaceStageChromeChildren
  debugOpen: boolean
  isSystemWorkspaceActive?: boolean
  messages: ChatMessage[]
  requestedWorkspacePath?: LooseOptional<string>
  requestedSystemWorkspacePath?: LooseOptional<string>
  sessionId: string
  selectedWorkerThreadId?: LooseOptional<string>
  workerThreadOpenRequestKey?: number
  workerThreads?: ChatWorkerThread[]
  projectRoots?: ProjectRootEntry[]
  workspaceRootPath?: LooseOptional<string>
  resourceModule?: LooseOptional<WorkbenchStageModule>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  onRequestedSystemWorkspacePathConsumed?: () => void
  onRequestedWorkspacePathConsumed?: () => void
  onSelectedWorkerThreadIdChange?: (threadId: Nullable<string>) => void
}

export function ChatWorkspaceStageChrome({
  activeWorkspaceSpace,
  children,
  debugOpen,
  isSystemWorkspaceActive = false,
  messages,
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
  workerThreadOpenRequestKey = 0,
  workerThreads = EmptyWorkerThreads,
  projectRoots,
  workspaceRootPath = null,
  resourceModule = null,
}: ChatWorkspaceStageChromeProps): ReactElement {
  const hasResourceModule = Boolean(resourceModule?.active)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { t } = useI18n()
  const [topBarControlsHost, setTopBarControlsHost] = useState<Nullable<HTMLElement>>(null)
  const [stageFileActions, setStageFileActions] = useState<ChatWorkspaceStageFileActions>(
    EmptyChatWorkspaceStageFileActions
  )
  const [isWorkspaceStageExpanded, setIsWorkspaceStageExpanded] = useState(false)
  const [isWorkspaceStageFilePanelOpen, setIsWorkspaceStageFilePanelOpen] = useState(false)
  const [isWorkspaceStageOpen, setIsWorkspaceStageOpen] = useState(hasResourceModule)
  const [activatedWorkspaceStageKey, setActivatedWorkspaceStageKey] =
    useState<Nullable<string>>(null)
  const [workspaceStageHasEditorTabs, setWorkspaceStageHasEditorTabs] = useState(false)
  const [openedWorkspaceStageWorkerThreadIds, setOpenedWorkspaceStageWorkerThreadIds] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [pendingFileChangeEntry, setPendingFileChangeEntry] =
    useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [pendingReviewFileChangeEntries, setPendingReviewFileChangeEntries] =
    useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const [activeWorkspaceStageAuxiliaryTabId, setActiveWorkspaceStageAuxiliaryTabId] =
    useState<Nullable<string>>(null)
  const workspaceStageHadVisibleContentRef = useRef(false)
  const selectedWorkerThreadAutoOpenRef = useRef<Nullable<string>>(null)
  const selectedWorkerThreadOpenRequestKeyRef = useRef(workerThreadOpenRequestKey)
  const hasSystemFileStage = isSystemWorkspaceActive
  const conversationMessages = useMemo(
    () => projectProductConversationMessagesForUi(messages),
    [messages]
  )
  const conversationWorkerThreads = useMemo(
    () => workerThreads.map(projectConversationWorkerThreadForUi),
    [workerThreads]
  )
  const stageWorkerThreadPlacement = useMemo(
    () => groupWorkerThreadsByTranscriptAnchor(conversationMessages, conversationWorkerThreads),
    [conversationMessages, conversationWorkerThreads]
  )
  const stageWorkerThreads = useMemo(
    () => listWorkerThreadsFromTranscriptPlacement(stageWorkerThreadPlacement),
    [stageWorkerThreadPlacement]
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
  const builtinSidePanelContributions = useMemo(
    () =>
      buildChatWorkspaceStageSidePanelContributions({
        activeProjectRoot: workspaceRootPath,
        onOpenBrowserLink,
        onOpenFileChange,
        onReviewFileChanges,
        sessionId,
        stageFileActions,
        t,
        visibleWorkerThreads: workspaceStageWorkerThreads,
        projectRoots,
      }),
    [
      onOpenBrowserLink,
      onOpenFileChange,
      onReviewFileChanges,
      sessionId,
      stageFileActions,
      t,
      workspaceStageWorkerThreads,
      workspaceRootPath,
      projectRoots,
    ]
  )
  const hasProjectStage = !!workspaceRootPath
  const workspaceStageKey = `${sessionId}:${activeWorkspaceSpace}:${workspaceRootPath ?? 'system'}`
  /**
   * 面板可见性的求值上下文**不含**面板自己带来的舞台可见性——否则「面板的 when 依赖舞台可见，
   * 而舞台可见性又取决于有没有面板」就成了循环。这里的 `stageVisible` 只算项目区 / 系统文件区 /
   * 已登记的辅助页签。
   */
  // @arch-guard:suspend code-style/prefer-meaningful-use-memo 理由：该对象是 workspaceStageSidePanelContributions 的 useMemo 依赖，引用必须稳定，否则可见面板与页签 id 每次渲染都会重算。
  const sidePanelConditionContext = useMemo<ShellContributionConditionContext>(
    () => ({
      space: activeWorkspaceSpace,
      stageVisible:
        hasProjectStage ||
        hasSystemFileStage ||
        hasResourceModule ||
        builtinSidePanelContributions.length > 0,
      stageOpen: isWorkspaceStageOpen,
      hasProjectStage,
      debugFeatures: debugFeaturesEnabled,
    }),
    [
      activeWorkspaceSpace,
      builtinSidePanelContributions.length,
      debugFeaturesEnabled,
      hasProjectStage,
      hasSystemFileStage,
      isWorkspaceStageOpen,
      hasResourceModule,
    ]
  )
  const workspaceStageSidePanelContributions = useMemo(
    () =>
      resolveVisibleShellContributions(
        builtinSidePanelContributions,
        'sidePanel',
        sidePanelConditionContext
      ),
    [builtinSidePanelContributions, sidePanelConditionContext]
  )
  const workspaceStageAuxiliaryTabIds = useMemo(
    () => workspaceStageSidePanelContributions.map((contribution) => contribution.id),
    [workspaceStageSidePanelContributions]
  )
  const resolveNextWorkspaceStageAuxiliaryTabId = useCallback(
    (closedTabId: string): Nullable<string> => {
      const closedIndex = workspaceStageAuxiliaryTabIds.indexOf(closedTabId)
      const remainingTabIds = workspaceStageAuxiliaryTabIds.filter((tabId) => tabId !== closedTabId)

      if (isEmpty(remainingTabIds)) return null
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
  }, [])
  const deactivateWorkspaceStageAuxiliaryTab = useCallback((): void => {
    setActiveWorkspaceStageAuxiliaryTabId(null)
  }, [])
  const handleWorkerThreadClose = useCallback(
    (threadId: string): void => {
      const closedTabId = buildWorkerThreadTabId(threadId)
      const nextActiveTabId = resolveNextWorkspaceStageAuxiliaryTabId(closedTabId)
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
        onSelectedWorkerThreadIdChange?.(readWorkerThreadIdFromPanelId(nextActiveTabId))
      }
    },
    [
      onSelectedWorkerThreadIdChange,
      resolveNextWorkspaceStageAuxiliaryTabId,
      selectedWorkerThreadId,
    ]
  )
  /**
   * 页签的选中 / 关闭接线：由**面板 id** 分派，而不是每个页签对象各自带一份闭包——注册项只声明
   * 「我是谁、我画什么」，交互由投影统一挂上。
   */
  const handleWorkspaceStageSidePanelSelect = useCallback(
    (panelId: string): void => {
      setActiveWorkspaceStageAuxiliaryTabId(panelId)
      const threadId = readWorkerThreadIdFromPanelId(panelId)
      if (threadId) onSelectedWorkerThreadIdChange?.(threadId)
    },
    [onSelectedWorkerThreadIdChange]
  )
  const handleWorkspaceStageSidePanelClose = useCallback(
    (panelId: string): void => {
      const threadId = readWorkerThreadIdFromPanelId(panelId)
      if (threadId) handleWorkerThreadClose(threadId)
    },
    [handleWorkerThreadClose]
  )
  const workspaceStageAuxiliaryTabs = useMemo(
    () =>
      projectShellSidePanelsToAuxiliaryTabs(workspaceStageSidePanelContributions, {
        activePanelId: activeWorkspaceStageAuxiliaryTabId,
        onSelect: handleWorkspaceStageSidePanelSelect,
        onClose: handleWorkspaceStageSidePanelClose,
      }),
    [
      activeWorkspaceStageAuxiliaryTabId,
      handleWorkspaceStageSidePanelClose,
      handleWorkspaceStageSidePanelSelect,
      workspaceStageSidePanelContributions,
    ]
  )
  const hasWorkspaceStage =
    hasProjectStage ||
    hasSystemFileStage ||
    Boolean(resourceModule) ||
    workspaceStageAuxiliaryTabs.length > 0
  const hasRequestedWorkspaceStagePath =
    !!requestedWorkspacePath?.trim() || !!requestedSystemWorkspacePath?.trim()
  const workspaceStageHasPendingEditorTabs =
    hasRequestedWorkspaceStagePath ||
    !!pendingFileChangeEntry ||
    !!pendingReviewFileChangeEntries?.length ||
    workspaceStageAuxiliaryTabs.length > 0
  const workspaceStageHasVisibleContent =
    hasResourceModule || workspaceStageHasEditorTabs || workspaceStageHasPendingEditorTabs
  const shouldMountWorkspaceStage =
    isWorkspaceStageOpen || activatedWorkspaceStageKey === workspaceStageKey
  const {
    contentRef,
    stagePaneRef,
    chatRailWidth,
    filePanelWidth,
    isFilePanelInline,
    onStageResizePointerDown,
    onFilePanelResizePointerDown,
  } = useWorkbenchStageLayout({
    hasStage: hasWorkspaceStage,
    debugOpen,
    expanded: isWorkspaceStageExpanded,
    open: isWorkspaceStageOpen,
  })
  const contentStyle = optionalWhen(hasWorkspaceStage, {
    '--chat-workspace-rail-width': `${chatRailWidth}px`,
  } as CSSProperties)

  const openWorkspaceStage = useCallback(
    (options: { revealProjectFiles?: boolean } = {}): void => {
      setActivatedWorkspaceStageKey(workspaceStageKey)
      setIsWorkspaceStageOpen(true)
      if (options.revealProjectFiles && hasProjectStage) {
        setIsWorkspaceStageFilePanelOpen(true)
      }
    },
    [hasProjectStage, workspaceStageKey]
  )

  const revealWorkspaceStageProjectFiles = useCallback(
    function revealWorkspaceStageProjectFiles(): void {
      openWorkspaceStage({ revealProjectFiles: true })
    },
    [openWorkspaceStage]
  )

  // 资源模块进入同一舞台；关闭舞台不卸载已经打开的文件编辑器。
  const resourceModuleId = resourceModule?.active ? resourceModule.id : null
  useEffect(() => {
    if (resourceModuleId) openWorkspaceStage()
  }, [openWorkspaceStage, resourceModuleId])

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
    if (!activeWorkspaceStageAuxiliaryTabId) return
    if (workspaceStageAuxiliaryTabIds.includes(activeWorkspaceStageAuxiliaryTabId)) return

    setActiveWorkspaceStageAuxiliaryTabId(null)
  }, [activeWorkspaceStageAuxiliaryTabId, workspaceStageAuxiliaryTabIds])

  /**
   * 舞台自动收起 —— **边沿触发，不是电平触发**。
   *
   * 只有「本次打开期间确实出现过内容」之后内容全部消失（关掉最后一个页签、改动清单被消费完）
   * 才收起。写成「没内容就收起」会让用户手动点开的空舞台在同一帧被关掉，也会让还在加载的舞台闪一下。
   */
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
    workerThreadOpenRequestKey,
  ])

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

  /**
   * 右侧按钮区 —— **注册表直渲**（蓝图 §10.6 第二行的绞杀者验收）。
   *
   * 迁移前这里是一段手写的 `topBarControls` 常量：4 个 `IconButton` + 内联合取的可见性，
   * 经 portal 投进 App 的宿主 div。现在官方按钮与 mod 贡献的按钮**同源同序**，
   * portal 里投的是注册表的渲染面，宿主 div 不再是「谁塞进来算谁」的自由挂载点。
   */
  const actionConditionContext: ShellContributionConditionContext = {
    space: activeWorkspaceSpace,
    stageVisible: hasWorkspaceStage,
    stageOpen: isWorkspaceStageOpen,
    hasProjectStage: hasProjectStage && !hasResourceModule,
    debugFeatures: debugFeaturesEnabled,
  }
  const workspaceStageActionContributions = resolveVisibleShellContributions(
    [
      ...buildProjectStageActionContributions({
        t,
        isWorkspaceStageExpanded,
        isWorkspaceStageOpen,
        isWorkspaceStageFilePanelOpen,
        hasWorkspaceStage,
        onToggleWorkspaceStageExpanded: toggleWorkspaceStageExpanded,
        onToggleWorkspaceStageFilePanel: toggleWorkspaceStageFilePanel,
        onToggleWorkspaceStageOpen: toggleWorkspaceStageOpen,
      }),
    ],
    'action',
    actionConditionContext
  )

  return (
    <section className={styles.root}>
      {topBarControlsHost
        ? createPortal(
            <ShellActionBar
              contributions={workspaceStageActionContributions}
              className={styles.workspaceStageControls}
              buttonClassName={styles.workspaceStageControlButton}
            />,
            topBarControlsHost
          )
        : null}
      <div
        ref={contentRef}
        className={styles.content}
        data-has-stage={hasWorkspaceStage}
        data-workspace-stage-expanded={isWorkspaceStageExpanded}
        data-workspace-stage-open={isWorkspaceStageOpen}
        style={contentStyle}
      >
        <div className={styles.chatRail}>{chatRail}</div>
        {hasWorkspaceStage && (
          <>
            <div
              className={styles.workspaceStageResizeHandle}
              data-chat-workspace-stage-splitter="true"
              role="separator"
              aria-orientation="vertical"
              aria-label={t('codeViewer.resizeWorkspaceStagePanes')}
              onPointerDown={onStageResizePointerDown}
            />
            <div ref={stagePaneRef} className={styles.stagePane}>
              <div
                className={styles.stageModule}
                data-active={!hasResourceModule}
                aria-hidden={hasResourceModule}
              >
                <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                  {!shouldMountWorkspaceStage ? null : workspaceRootPath ? (
                    <LazyChatProjectWorkspaceStage
                      key={workspaceStageKey}
                      sessionId={sessionId}
                      workspaceRootPath={workspaceRootPath}
                      activeWorkspacePath={requestedWorkspacePath}
                      auxiliaryTabs={workspaceStageAuxiliaryTabs}
                      requestedFileChangeEntry={pendingFileChangeEntry}
                      requestedReviewFileChangeEntries={pendingReviewFileChangeEntries}
                      requestedWorkspacePath={requestedWorkspacePath}
                      embeddedChrome={{
                        filePanelWidth,
                        isFilePanelInline,
                        isFilePanelOpen: isWorkspaceStageFilePanelOpen,
                        onFilePanelResizePointerDown,
                      }}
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
              {resourceModule && (
                <div
                  className={styles.stageModule}
                  data-active={resourceModule.active}
                  aria-hidden={!resourceModule.active}
                  data-workbench-module={resourceModule.id}
                  role="region"
                  aria-label={resourceModule.label}
                >
                  {resourceModule.content}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
