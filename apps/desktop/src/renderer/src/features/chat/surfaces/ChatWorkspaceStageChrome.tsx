// 域：**会话页工作区外壳**（左聊天列 + 右舞台的容器；舞台内容本身归 Project/System 舞台组件）。
//
// ## 组织（三块，各自独立，读的顺序）
//  1. **面板注册与投影**（`buildChatWorkspaceStageSidePanelContributions` → `resolveVisibleShellContributions`
//     → `projectShellSidePanelsToAuxiliaryTabs`）：官方页签（worker 线程 / 技能预览）与 mod 贡献的
//     侧面板走同一张注册表、同一份排序、同一个错误边界；选中/关闭由投影统一挂上，**不写在页签对象里**。
//  2. **尺寸与拖拽**（`clampWorkspaceStage*Width` / `syncWorkspaceStageLayout` / `usePointerResize`）：
//     聊天列宽与文件面板宽两根轴，各自 clamp，随容器 ResizeObserver 重算。
//  3. **贡献点装配**（`buildWorkspaceStageActionContributions` + `materializeModShellActionContributions`）：
//     右上按钮区经 portal 投进 App 的宿主 div，官方按钮与 mod 按钮同源同序。
//
// ## 关键不变量（改这些会破什么）
//  - **可见性求值不能自指**：`sidePanelConditionContext.stageVisible` 只算**官方落点**
//    （项目区/系统文件区/官方页签），**不含 mod 面板带来的可见性**——否则「面板的 when 依赖舞台可见，
//    而舞台可见性又取决于有没有面板」成环。mod 面板能否让舞台出现由下面的 `hasWorkspaceStage` 决定。
//  - **`workspaceStageSidePanelContributions` 的依赖表列的是 context 的字段而不是 context 对象**：
//    该对象每次渲染都是新引用，挂对象会让 memo 恒失效。加字段时记得同步这张表。
//  - **自动关闭是一次性边沿**（`workspaceStageHadVisibleContentRef`）：舞台只在「曾经有内容 → 现在没内容」
//    这一次跳变时自动收起；不是「没内容就收起」。否则用户手动打开的空舞台会被立刻关掉。
//  - **宽度镜像 ref 是刻意的**：指针拖拽回调需要在同一帧读到最新宽度，state 在下一帧才到；
//    所以 setState 与 ref 同写。读时一律用 ref，别改成读 state（会拖出橡皮筋）。
//  - **面板 id 即分派键**：`worker-thread:` / `skill:` 前缀决定关闭走哪条状态（worker 线程有 opened/closed
//    两个集合，mod 面板只有 closed 集合，因为它的"在不在"由 `when` 判定）。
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
import { isEmpty, isFunction, optionalWhen, toNullable } from '@velaros-ai/core'
import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import {
  findWorkerThreadReplacementForDispatchPlaceholder,
  groupWorkerThreadsByTranscriptAnchor,
  listWorkerThreadsFromTranscriptPlacement,
} from '@velaros-ai/ui/conversation'
import { usePointerResize } from '@velaros-ai/ui/hooks/usePointerResize'
import type { WorkspaceRootEntry } from '@velaros-ai/workspace/contracts'

import { type WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import { hasWorkspaceSpaceToolScope } from '@components/business/workspace/workspaceSpaceDescriptors'
import {
  getWorkerThreadStatusLabel,
  resolveWorkerThreadSummaryTone,
} from '@components/chat/conversation/worker-threads/workerThreadPresentation.pure'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import type { ChatMessage, ChatWorkerThread } from '@hooks/chat'
import { useChatStore } from '@hooks/chat/runtime/models/chatStore'
import { useEventListener } from '@hooks/generic'
import { formatWorkerThreadDisplayName } from '@utils/chat/workerThreadDisplay.utils'
import {
  readShellOpenPanelRequest,
  ShellOpenPanelEventName,
} from '@utils/shell/shellContributionEvents'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EmptyChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { EngineReadinessCard } from '@/features/chat/surfaces/EngineReadinessCard'
import { isGameModActive, isGameWorkspaceSpace } from '@/features/game/gameModActivation'
import { useGameToolCardRegistrations } from '@/features/game/gameToolCardChannel'
import {
  buildWorkspaceStageActionContributions,
  defineShellSidePanelContribution,
  materializeModShellActionContributions,
  materializeModShellSidePanelContributions,
  projectShellSidePanelsToAuxiliaryTabs,
  resolveVisibleShellContributions,
  ShellActionBar,
  type ShellContributionConditionContext,
  type ShellSidePanelContribution,
  useModToolCardRegistrations,
  useShellIntentPorts,
  useShellModOverview,
} from '@/features/shell/contributions'
import { useI18n } from '@/i18n'
import {
  projectConversationWorkerThreadForUi,
  projectProductConversationMessagesForUi,
  restoreConversationWorkerThreadForProduct,
} from '@/runtime/conversation/projectProductConversationForUi'

import styles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

const LazyChatProjectWorkspaceStage = lazy(async () =>
  import('@/features/chat/surfaces/ChatProjectWorkspaceStage').then((module) => ({
    default: module.ChatProjectWorkspaceStage,
  }))
)
const LazyGameWorkspaceStage = lazy(async () =>
  import('@/features/game/GameWorkspaceStage').then((module) => ({
    default: module.GameWorkspaceStage,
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
const MinimumWorkspaceStageSidePanelWidth = 420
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

interface ChatWorkspaceStageSidePanelContributionsInput {
  activeWorkspaceRoot?: LooseOptional<string>
  onOpenBrowserLink?: (url: string) => void | Promise<void>
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
  openedSkillPreviews: ChatWorkspaceStageSkillPreview[]
  sessionId: string
  stageFileActions: ChatWorkspaceStageFileActions
  t: ReturnType<typeof useI18n>['t']
  visibleWorkerThreads: ChatWorkerThread[]
  workspaceRoots?: WorkspaceRootEntry[]
}

const WorkerThreadPanelIdPrefix = 'worker-thread:'
const SkillPreviewPanelIdPrefix = 'skill:'

function buildWorkerThreadTabId(threadId: string): string {
  return `${WorkerThreadPanelIdPrefix}${threadId}`
}

function buildSkillPreviewTabId(skill: Pick<ChatWorkspaceStageSkillPreview, 'id'>): string {
  return `${SkillPreviewPanelIdPrefix}${skill.id}`
}

/** 面板 id → worker 线程 id；不是 worker 面板返回 null。 */
function readWorkerThreadIdFromPanelId(panelId: Nullable<string>): Nullable<string> {
  if (!panelId?.startsWith(WorkerThreadPanelIdPrefix)) return null

  return panelId.slice(WorkerThreadPanelIdPrefix.length)
}

/**
 * 官方辅助页签（worker 线程 / 技能预览）→ **`ui.sidePanels` 注册项**（蓝图 §10.6 第三行）。
 *
 * 取代了原先直接拼 `CodeViewerAuxiliaryTab[]` 的 `buildChatWorkspaceStageAuxiliaryTabs()`：
 * 选中 / 关闭这类**交互接线**不再写死在每个页签对象里，而是由注册表投影
 * （`projectShellSidePanelsToAuxiliaryTabs`）统一挂上——官方面板与 mod 面板因此共用同一条
 * 投影、同一份排序、同一个错误边界。
 *
 * 内容页签（file / diff / preview）**明确不迁**：那是查看器的内核形状，不是贡献点。
 */
function buildChatWorkspaceStageSidePanelContributions({
  activeWorkspaceRoot,
  onOpenBrowserLink,
  onOpenFileChange,
  onReviewFileChanges,
  openedSkillPreviews,
  sessionId,
  stageFileActions,
  t,
  visibleWorkerThreads,
  workspaceRoots,
}: ChatWorkspaceStageSidePanelContributionsInput): readonly ShellSidePanelContribution[] {
  // 注册表对重复 id 是拒载（不可复现的界面比缺一个页签更糟），而 worker 线程来自转录投影——
  // 万一同一线程被锚定两次，这里先按 threadId 去重，别让一条脏数据把整个会话页炸掉。
  const seenThreadIds = new Set<string>()
  const workerThreadPanels = visibleWorkerThreads
    .filter((thread) => {
      if (seenThreadIds.has(thread.threadId)) return false

      seenThreadIds.add(thread.threadId)
      return true
    })
    .map((thread, index) => {
      const tabLabel = formatWorkerThreadDisplayName(thread, index, t)
      const statusLabel = getWorkerThreadStatusLabel(thread, t)
      const isRunning = resolveWorkerThreadSummaryTone(thread) === 'running'

      return defineShellSidePanelContribution({
        id: buildWorkerThreadTabId(thread.threadId),
        // worker 线程排在技能预览之前（保持迁移前的页签顺序）。
        order: 100 + index,
        title: t('chat.workerThreadActivityLabel', {
          name: tabLabel,
          status: statusLabel,
        }),
        label: tabLabel,
        icon: optionalWhen(
          isRunning,
          <span className={styles.workerThreadStageTabDot} aria-hidden="true" />
        ),
        render: () => (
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
      })
    })

  const skillPanels = openedSkillPreviews.map((skill, index) =>
    defineShellSidePanelContribution({
      id: buildSkillPreviewTabId(skill),
      order: 200 + index,
      title: skill.label,
      iconId: 'skill',
      render: () => (
        <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
          <LazyChatSkillPreviewPanel skill={skill} />
        </Suspense>
      ),
    })
  )

  return [...workerThreadPanels, ...skillPanels]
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
            containerWidth - MinimumWorkspaceStageSidePanelWidth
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
              ? stageWidth - MinimumWorkspaceStageSidePanelWidth
              : Math.floor(stageWidth * 0.82)
          )
        )
      : MaximumWorkspaceStageFilePanelWidth

  return Math.max(MinimumWorkspaceStageFilePanelWidth, Math.min(availableMaximumWidth, width))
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
  requestedSkillPreview?: LooseOptional<ChatWorkspaceStageSkillPreview>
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
  onSelectedWorkerThreadIdChange?: (threadId: Nullable<string>) => void
}

export function ChatWorkspaceStageChrome({
  activeWorkspaceSpace,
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
  requestedSkillPreview = null,
  selectedWorkerThreadId = null,
  sessionId,
  workerThreadOpenRequestKey = 0,
  workerThreads = EmptyWorkerThreads,
  workspaceRoots,
  workspaceRootPath = null,
}: ChatWorkspaceStageChromeProps): ReactElement {
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { t } = useI18n()
  const shellIntentPorts = useShellIntentPorts()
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
  const [activatedWorkspaceStageKey, setActivatedWorkspaceStageKey] =
    useState<Nullable<string>>(null)
  const [workspaceStageHasEditorTabs, setWorkspaceStageHasEditorTabs] = useState(false)
  const [closedWorkerThreadIds, setClosedWorkerThreadIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const [openedWorkspaceStageWorkerThreadIds, setOpenedWorkspaceStageWorkerThreadIds] = useState<
    ReadonlySet<string>
  >(() => new Set())
  const [openedWorkspaceStageSkillPreviews, setOpenedWorkspaceStageSkillPreviews] = useState<
    ChatWorkspaceStageSkillPreview[]
  >([])
  const [pendingFileChangeEntry, setPendingFileChangeEntry] =
    useState<Nullable<FileChangeSummaryListEntry>>(null)
  const [pendingReviewFileChangeEntries, setPendingReviewFileChangeEntries] =
    useState<Nullable<FileChangeSummaryListEntry[]>>(null)
  const [activeWorkspaceStageAuxiliaryTabId, setActiveWorkspaceStageAuxiliaryTabId] =
    useState<Nullable<string>>(null)
  // mod 面板没有「打开过」的状态（`when` 命中即在），关闭因此记在这里；`open-panel` 意图会撤销它。
  const [closedShellSidePanelIds, setClosedShellSidePanelIds] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const chatRailWidthRef = useRef(chatRailWidth)
  const filePanelWidthRef = useRef(filePanelWidth)
  const isWorkspaceStageFilePanelInlineRef = useRef(isWorkspaceStageFilePanelInline)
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
    () =>
      listWorkerThreadsFromTranscriptPlacement(stageWorkerThreadPlacement).map(
        restoreConversationWorkerThreadForProduct
      ),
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
  const builtinSidePanelContributions = useMemo(
    () =>
      buildChatWorkspaceStageSidePanelContributions({
        activeWorkspaceRoot: workspaceRootPath,
        onOpenBrowserLink,
        onOpenFileChange,
        onReviewFileChanges,
        openedSkillPreviews: openedWorkspaceStageSkillPreviews,
        sessionId,
        stageFileActions,
        t,
        visibleWorkerThreads: workspaceStageWorkerThreads,
        workspaceRoots,
      }),
    [
      onOpenBrowserLink,
      onOpenFileChange,
      onReviewFileChanges,
      openedWorkspaceStageSkillPreviews,
      sessionId,
      stageFileActions,
      t,
      workspaceStageWorkerThreads,
      workspaceRootPath,
      workspaceRoots,
    ]
  )
  const modShellOverview = useShellModOverview()
  const gameModActive = isGameModActive(modShellOverview)
  const hasGameStage = gameModActive && isGameWorkspaceSpace(activeWorkspaceSpace)
  const engineBinding = useChatStore(
    (state) =>
      state.chat.folders.find((folder) => folder.memberSessionIds.includes(sessionId))
        ?.executionBinding ?? null
  )
  const hasEngineSession =
    hasWorkspaceSpaceToolScope(activeWorkspaceSpace, 'engine') && !!engineBinding
  const hasProjectStage = !!workspaceRootPath && !hasGameStage && !hasEngineSession
  const workspaceStageKey = `${sessionId}:${activeWorkspaceSpace}:${workspaceRootPath ?? 'system'}`
  // 工具卡走 ToolRenderRegistry（不进三轴注册表），在这里跟着同一份快照同步：mod 启停后
  // 聊天流里的自定义卡随之出现 / 回落，不需要重启（10.7 缝合的渲染那一半）。
  useModToolCardRegistrations(modShellOverview)
  useGameToolCardRegistrations(modShellOverview)
  const modSidePanelContributions = useMemo(
    () => materializeModShellSidePanelContributions(modShellOverview),
    [modShellOverview]
  )
  /**
   * 面板可见性的求值上下文**不含**面板自己带来的舞台可见性——否则「面板的 when 依赖舞台可见，
   * 而舞台可见性又取决于有没有面板」就成了循环。这里的 `stageVisible` 只算官方落点
   * （项目区 / 系统文件区 / 官方辅助页签），mod 面板能不能让舞台出现由下面的 hasWorkspaceStage 决定。
   */
  const sidePanelConditionContext: ShellContributionConditionContext = {
    space: activeWorkspaceSpace,
    stageVisible:
      hasGameStage ||
      hasProjectStage ||
      hasSystemFileStage ||
      builtinSidePanelContributions.length > 0,
    stageOpen: isWorkspaceStageOpen,
    hasProjectStage,
    debugFeatures: debugFeaturesEnabled,
  }
  const workspaceStageSidePanelContributions = useMemo(
    () =>
      resolveVisibleShellContributions(
        [
          ...builtinSidePanelContributions,
          ...modSidePanelContributions.filter(
            (contribution) => !closedShellSidePanelIds.has(contribution.id)
          ),
        ],
        'sidePanel',
        sidePanelConditionContext
      ),

    [
      builtinSidePanelContributions,
      closedShellSidePanelIds,
      modSidePanelContributions,
      sidePanelConditionContext.space,
      sidePanelConditionContext.stageVisible,
      sidePanelConditionContext.stageOpen,
      sidePanelConditionContext.hasProjectStage,
      sidePanelConditionContext.debugFeatures,
    ]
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
    setClosedWorkerThreadIds((current) => {
      if (!current.has(threadId)) return current

      const next = new Set(current)
      next.delete(threadId)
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
  /** 关闭非 worker 线程的面板：官方技能预览走 opened 列表，mod 面板走已关闭集合。 */
  const closeNonWorkerSidePanel = useCallback(
    (closedTabId: string): void => {
      const nextActiveTabId = resolveNextWorkspaceStageAuxiliaryTabId(closedTabId)

      setOpenedWorkspaceStageSkillPreviews((current) =>
        current.filter((item) => buildSkillPreviewTabId(item) !== closedTabId)
      )
      // 非官方面板（mod 贡献）没有 opened 状态，改记进已关闭集合。
      setClosedShellSidePanelIds((current) => {
        if (closedTabId.startsWith(SkillPreviewPanelIdPrefix) || current.has(closedTabId))
          return current

        const next = new Set(current)
        next.add(closedTabId)
        return next
      })
      setActiveWorkspaceStageAuxiliaryTabId((current) =>
        current === closedTabId ? nextActiveTabId : current
      )
    },
    [resolveNextWorkspaceStageAuxiliaryTabId]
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
   * 页签的选中 / 关闭接线：由**面板 id** 分派，而不是每个页签对象各自带一份闭包。
   *
   * 这是迁移带来的结构差别——注册项只声明「我是谁、我画什么」，交互由投影统一挂上，
   * 因此 mod 面板天然拿到与官方面板一样的选中 / 关闭行为，不需要各自实现。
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
      if (threadId) {
        handleWorkerThreadClose(threadId)
        return
      }

      closeNonWorkerSidePanel(panelId)
    },
    [closeNonWorkerSidePanel, handleWorkerThreadClose]
  )
  const workspaceStageAuxiliaryTabs = useMemo(
    () =>
      projectShellSidePanelsToAuxiliaryTabs(workspaceStageSidePanelContributions, {
        activePanelId: activeWorkspaceStageAuxiliaryTabId,
        onSelect: handleWorkspaceStageSidePanelSelect,
        onClose: handleWorkspaceStageSidePanelClose,
        ports: shellIntentPorts,
      }),
    [
      activeWorkspaceStageAuxiliaryTabId,
      handleWorkspaceStageSidePanelClose,
      handleWorkspaceStageSidePanelSelect,
      shellIntentPorts,
      workspaceStageSidePanelContributions,
    ]
  )
  const hasWorkspaceStage =
    hasGameStage || hasProjectStage || hasSystemFileStage || workspaceStageAuxiliaryTabs.length > 0
  const hasRequestedWorkspaceStagePath =
    !!requestedWorkspacePath?.trim() || !!requestedSystemWorkspacePath?.trim()
  const workspaceStageHasPendingEditorTabs =
    hasRequestedWorkspaceStagePath ||
    !!pendingFileChangeEntry ||
    !!pendingReviewFileChangeEntries?.length ||
    workspaceStageAuxiliaryTabs.length > 0
  const workspaceStageHasVisibleContent =
    workspaceStageHasEditorTabs || workspaceStageHasPendingEditorTabs
  const shouldMountWorkspaceStage =
    hasGameStage || isWorkspaceStageOpen || activatedWorkspaceStageKey === workspaceStageKey
  const contentStyle = optionalWhen(hasWorkspaceStage, {
    '--chat-workspace-rail-width': `${chatRailWidth}px`,
  } as CSSProperties)

  useEffect(() => {
    if (!hasGameStage) return
    setActivatedWorkspaceStageKey(workspaceStageKey)
    setIsWorkspaceStageExpanded(false)
    setIsWorkspaceStageOpen(true)
  }, [hasGameStage, workspaceStageKey])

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
  const conversationRail = isFunction(children) ? children(chatRailFileActions) : children
  const chatRail =
    hasEngineSession && engineBinding ? (
      <div className={styles.engineChatRail}>
        <EngineReadinessCard
          engineId={engineBinding.engineId}
          workspaceRoot={engineBinding.workspaceRoot}
        />
        {conversationRail}
      </div>
    ) : (
      conversationRail
    )

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(ChatWorkspaceStageTopBarControlsId))
  }, [])

  /**
   * `open-panel` 意图的接收端：右侧栏归本舞台所有，因此意图执行器广播、这里接住。
   * 之前被关掉的面板会被重新放出来——「打开」压过「上次关掉了」，否则 mod 的入口按钮会点了没反应。
   */
  useEventListener(ShellOpenPanelEventName, (event: Event) => {
    const panelId = readShellOpenPanelRequest(event)
    if (!panelId) return

    setClosedShellSidePanelIds((current) => {
      if (!current.has(panelId)) return current

      const next = new Set(current)
      next.delete(panelId)
      return next
    })
    openWorkspaceStage()
    handleWorkspaceStageSidePanelSelect(panelId)
  })

  useEffect(() => {
    if (!hasRequestedWorkspaceStagePath) return

    deactivateWorkspaceStageAuxiliaryTab()
    openWorkspaceStage()
  }, [deactivateWorkspaceStageAuxiliaryTab, hasRequestedWorkspaceStagePath, openWorkspaceStage])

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

  /**
   * 布局重算：容器宽 → 聊天列 clamp，舞台宽 → 文件面板 clamp 与内联/覆盖判定。
   * 每处 setState 都同时写回镜像 ref——拖拽回调在同一帧要读到新值，state 要到下一帧才可见。
   */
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
    hasProjectStage,
    debugFeatures: debugFeaturesEnabled,
  }
  const workspaceStageActionContributions = resolveVisibleShellContributions(
    [
      ...buildWorkspaceStageActionContributions({
        t,
        isWorkspaceStageExpanded,
        isWorkspaceStageOpen,
        isWorkspaceStageFilePanelOpen,
        hasWorkspaceStage,
        debugOpen,
        canToggleDebugPane: !!onDebugOpenChange,
        onToggleWorkspaceStageExpanded: toggleWorkspaceStageExpanded,
        onToggleWorkspaceStageFilePanel: toggleWorkspaceStageFilePanel,
        onToggleWorkspaceStageOpen: toggleWorkspaceStageOpen,
        onToggleDebugPane: toggleDebugPane,
      }),
      ...materializeModShellActionContributions(modShellOverview),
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
              ports={shellIntentPorts}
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
              onPointerDown={handleWorkspaceStageResizePointerDown}
            />
            <div ref={stagePaneRef} className={styles.stagePane}>
              <Suspense fallback={<div className={styles.stageLoading} aria-busy="true" />}>
                {!shouldMountWorkspaceStage ? null : hasGameStage ? (
                  <LazyGameWorkspaceStage key={workspaceStageKey} sessionId={sessionId} />
                ) : workspaceRootPath ? (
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
                      isFilePanelInline: isWorkspaceStageFilePanelInline,
                      isFilePanelOpen: isWorkspaceStageFilePanelOpen,
                      onFilePanelResizePointerDown: handleWorkspaceFilePanelResizePointerDown,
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
          </>
        )}
      </div>
    </section>
  )
}
