/** 统一会话工作台：聊天恒在，文件与子任务按需打开，浏览器使用独立窗口。 */
import { lazy, type ReactElement, Suspense, useCallback } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import type { FileChangeSummaryListEntry } from '@velaros-ai/ui/conversation'
import { ChatThinkingVisibilityProvider } from '@velaros-ai/ui/conversation'
import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAgentSurfaceRuntimeContext } from '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext'
import { ChatCommandConsoleEntryPoint } from '@/features/chat/surfaces/ChatCommandConsoleEntryPoint'
import { ChatDebugSplitSurface } from '@/features/chat/surfaces/ChatDebugSplitSurface'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { ChatWorkspaceStageChrome } from '@/features/chat/surfaces/ChatWorkspaceStageChrome'
import type { ChatWorkspaceStageActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import { getDisplayedChatSession } from '@/hooks/chat/runtime/models/chatStore'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { rendererIpc } from '@/ipc'

import { useExecutionWorkbenchSession } from './hooks/useExecutionWorkbenchSession'
import type { WorkbenchSidePanelControl } from './workbenchSidePanel'

const DebugPane = lazy(async () => ({
  default: (await import('@/features/chat/surfaces/ChatDebugPaneSurface')).ChatDebugPaneSurface,
}))
export interface ExecutionWorkbenchProps {
  conversationRefreshKey: number
  resources: Nullable<DesktopSpaceOverview>
  sidePanel: WorkbenchSidePanelControl
  onOpenSettingsLocation?: (tab: 'model', focus: 'provider') => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}
export function ExecutionWorkbench({
  conversationRefreshKey,
  resources,
  sidePanel,
  onOpenSettingsLocation,
  debugOpen = false,
  onDebugOpenChange,
}: ExecutionWorkbenchProps): ReactElement {
  const chat = useAgentSurfaceRuntimeContext({ onOpenSettingsLocation })
  const openModelSettings = useCallback(
    () => onOpenSettingsLocation?.('model', 'provider'),
    [onOpenSettingsLocation]
  )
  const { composer, conversation } = useExecutionWorkbenchSession({
    chat,
    resources,
    onOpenModelSettings: onOpenSettingsLocation ? openModelSettings : undefined,
  })
  const session = chat.chatRuntime.currentSession
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const projects = resources?.projectRoots ?? []
  const projectRoot = resources?.activeProjectRoot ?? null
  const openBrowser = useCallback(
    async (url: string): Promise<void> => {
      try {
        Result.unwrap(await rendererIpc.browser.enterBrowserSite(session.id, url))
        Result.unwrap(await rendererIpc.browser.showSessionWindow(session.id))
      } catch (error) {
        Log.tag('Workbench').caught('打开网页失败', error)
        if (getDisplayedChatSession().id === session.id)
          messageLatest.current.error({
            title: tLatest.current('browser.navigationFailed'),
            description: translateAppErrorMessage(locale, error),
          })
      }
    },
    [locale, messageLatest, session.id, tLatest]
  )
  const selectFileProject = useCallback(
    async (root?: LooseOptional<string>): Promise<boolean> => {
      try {
        if (root && root !== projectRoot)
          Result.unwrap(await rendererIpc.project.setActiveProjectRoot(session.id, root))
        return getDisplayedChatSession().id === session.id
      } catch (error) {
        Log.tag('Workbench').caught('切换文件项目失败', error)
        if (getDisplayedChatSession().id === session.id)
          messageLatest.current.error({
            title: tLatest.current('workspace.operationFailed'),
            description: translateAppErrorMessage(locale, error),
          })
        return false
      }
    },
    [locale, messageLatest, projectRoot, session.id, tLatest]
  )
  const renderChat = (actions: ChatWorkspaceStageActions): ReactElement => (
    <ChatSessionPaneSurface
      capabilities={{
        composer,
        execution: {
          answerInteraction: chat.chatRuntime.answerInteraction,
          translateThinkingBlock: chat.chatRuntime.translateThinkingBlock,
        },
      }}
      composerControl={composer.control}
      conversation={conversation.conversationState}
      conversationRefreshKey={`${conversationRefreshKey}:${session.id}`}
      followLocked={conversation.followLocked}
      isLanding={conversation.isLanding}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      onOpenBrowserLink={openBrowser}
      onOpenProjectPath={actions.onOpenProjectPath}
      selectedWorkerThreadId={actions.selectedWorkerThreadId}
      onOpenWorkerThread={actions.onOpenWorkerThread}
      onOpenFileChange={async (entry: FileChangeSummaryListEntry) => {
        if (await selectFileProject(entry.rootPath)) await actions.onOpenFileChange?.(entry)
      }}
      onReviewFileChanges={actions.onReviewFileChanges}
      onFollowLockedChange={conversation.setFollowLocked}
    />
  )
  const pane = (
    <ChatWorkspaceStageChrome
      key={session.id}
      sessionId={session.id}
      sidePanel={sidePanel}
      debugOpen={debugOpen}
      projectRoots={projects}
      projectRoot={projectRoot}
      workerThreads={session.workerThreads}
      onOpenBrowserLink={openBrowser}
      onSelectFileProject={selectFileProject}
    >
      {renderChat}
    </ChatWorkspaceStageChrome>
  )
  return (
    <ChatThinkingVisibilityProvider visible={!!composer.control.input.thinkingVisibility?.value}>
      <ChatCommandConsoleEntryPoint sessionId={session.id} />
      <ChatDebugSplitSurface
        mainPane={pane}
        debugPane={
          debugOpen ? (
            <Suspense fallback={null}>
              <DebugPane
                sessionId={session.id}
                onOpenChange={onDebugOpenChange}
                trace={session.trace}
                runtime={session.runtime}
                isStreaming={session.isStreaming}
              />
            </Suspense>
          ) : null
        }
      />
    </ChatThinkingVisibilityProvider>
  )
}
