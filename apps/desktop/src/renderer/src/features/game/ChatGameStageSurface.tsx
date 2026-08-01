/**
 * 域：**游戏空间的会话页外壳**——主区 = 游戏舞台（左），侧区 = 可拖拽的聊天栏（右）。
 *
 * ## 判决：复用浏览器空间那套布局机制，不另起第三套
 * 游戏空间此前走 `ChatWorkspaceStageChrome`：那套是「聊天在左、舞台在右」，舞台只占约 1/3 宽。
 * 用户要求「参考浏览器空间把画面放到左边」。做法是共用同一条机制而不是抄一遍：
 *  - **左右由 {@link ChatWindow} 决定**：`mainPane` 在前（`flex-1`），`sidePane` 在后（定宽 `aside`）。
 *    画面进 `mainPane`、聊天进 `sidePane`，于是画面在左——与浏览器空间**完全同一条路径**。
 *  - **侧栏宽度机制共用** `useStageSideChatWidth`（钳制 / 拖拽 / CSS 变量），
 *    CSS 类也共用 `ChatWindow.module.css` 的 `stageResizableSidePane`。
 *
 * 刻意**不**复用 `ChatBrowserStageSurface` 整体：那个文件里的优先级链（调试面板 > 覆盖面 +
 * 联动聊天 > …）、地址栏、产物面板、popout 全是浏览器语义，上提到共享层只会把浏览器知识
 * 摊给游戏空间。共享的是机制，不是语义。
 *
 * ## 顶栏必须自己投（第一版漏了，是个死锁）
 * 顶栏按钮区是 `App` 里的一个 portal 宿主，**谁承载布局谁负责投**。第一版只搬了布局，顶栏整条
 * 没投，于是游戏会话里：① mod 经 `ui.actions` 贡献的按钮全部消失；② 调试面板开关消失，而
 * `chatDebugPanelOpen` 是跨空间存活的应用级状态——带着「调试面板开着」切进游戏会话，侧区被面板
 * 占满、聊天整块不渲染，面板自己又是 `showCloseButton={false}`，用户只能切走。
 * 这里因此按注册表直渲（与 `ChatWorkspaceStageChrome` 同源同序），而不是手写 IconButton：
 * 舞台展开 / 文件树 / 侧栏显隐三格靠 `when` 与 `stageVisible:false` 自然出局，
 * 不需要在这里判断「哪些按钮对游戏空间有意义」。
 */
import { type ReactElement, type ReactNode, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { ChatWindow } from '@components/chat/ChatWindow'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@hooks/generic'
import { ChatWorkspaceStageTopBarControlsId } from '@/features/chat/surfaces/chatTopBarControlsHost'
import { useStageSideChatWidth } from '@/features/chat/surfaces/useStageSideChatWidth'
import { GameWorkspaceStage } from '@/features/game/GameWorkspaceStage'
import {
  buildDebugPaneActionContribution,
  materializeModShellActionContributions,
  resolveVisibleShellContributions,
  ShellActionBar,
  type ShellContributionConditionContext,
  useShellIntentPorts,
  useShellModOverview,
} from '@/features/shell/contributions'
import { useI18n } from '@/i18n'

import chatWindowStyles from '@/styles/components/chat/ChatWindow.module.css'
import workspaceStageStyles from '@/styles/features/chat/ChatWorkspaceStageChrome.module.css'

interface ChatGameStageSurfaceProps {
  sessionId: string
  /** 会话声明的游戏工程根（`ChatSession.rootPath`）；舞台的工程解析只认这一份声明。 */
  projectRoot: Nullable<string>
  /** 会话所在空间；顶栏贡献项的 `when` 求值要它。 */
  workspaceSpace: WorkspaceSpaceKind
  /** 侧区聊天面板（由页面用 `variant: 'side'` 渲染）。 */
  chatPane: ReactNode
  /** 调试面板：开着时**独占**侧区（与浏览器空间同一档优先级）。 */
  debugPane?: ReactNode
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
  overlay?: ReactNode
}

export function ChatGameStageSurface({
  sessionId,
  projectRoot,
  workspaceSpace,
  chatPane,
  debugPane,
  debugOpen = false,
  onDebugOpenChange,
  overlay,
}: ChatGameStageSurfaceProps): ReactElement {
  const { t } = useI18n()
  const sideChat = useStageSideChatWidth(true)
  const [topBarControlsHost, setTopBarControlsHost] = useState<Nullable<HTMLElement>>(null)
  const { debugFeaturesEnabled } = useRendererPreferences()
  const shellIntentPorts = useShellIntentPorts()
  const modShellOverview = useShellModOverview()
  const toggleDebugPane = useMemoizedFn((): void => {
    onDebugOpenChange?.(!debugOpen)
  })

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(ChatWorkspaceStageTopBarControlsId))
  }, [])

  // 游戏空间没有 Velar 的工作区舞台（主区归游戏画面），因此 stageVisible/stageOpen/hasProjectStage
  // 一律为假——舞台展开、文件树、侧栏显隐三格由各自的 `when` 自然出局，这里不写「哪些按钮该在」。
  const actionConditionContext: ShellContributionConditionContext = {
    space: workspaceSpace,
    stageVisible: false,
    stageOpen: false,
    hasProjectStage: false,
    debugFeatures: debugFeaturesEnabled,
  }
  const topBarContributions = resolveVisibleShellContributions(
    [
      ...buildDebugPaneActionContribution({
        t,
        debugOpen,
        canToggleDebugPane: !!onDebugOpenChange,
        onToggleDebugPane: toggleDebugPane,
      }),
      ...materializeModShellActionContributions(modShellOverview),
    ],
    'action',
    actionConditionContext
  )

  const resizableChatPane = (
    <>
      <div
        className={chatWindowStyles.stageSideChatResizeHandle}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('workspace.gameStageResizeChat')}
        onPointerDown={sideChat.onResizePointerDown}
      >
        <span className={chatWindowStyles.stageSideChatResizeHandleBar} />
      </div>
      {chatPane}
    </>
  )

  return (
    <>
      <ChatWindow
        mainPane={<GameWorkspaceStage sessionId={sessionId} projectRoot={projectRoot} />}
        sidePane={debugPane ?? resizableChatPane}
        sidePaneClassName={debugPane ? undefined : chatWindowStyles.stageResizableSidePane}
        sidePaneStyle={debugPane ? undefined : sideChat.style}
        overlay={overlay}
      />
      {topBarControlsHost
        ? createPortal(
            <ShellActionBar
              contributions={topBarContributions}
              ports={shellIntentPorts}
              className={workspaceStageStyles.workspaceStageControls}
              buttonClassName={workspaceStageStyles.workspaceStageControlButton}
            />,
            topBarControlsHost
          )
        : null}
    </>
  )
}
