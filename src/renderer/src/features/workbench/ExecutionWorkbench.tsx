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
import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { useFeatureEnabled } from '@/features/features/useFeatureCatalog'
import { featureCatalogStore } from '@/features/features/featureCatalogStore'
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
  onSelectFileProject: (root: string) => Promise<boolean>
  sidePanel: WorkbenchSidePanelControl
  onOpenSettingsLocation?: (tab: 'model', focus: 'provider') => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}
export function ExecutionWorkbench(props: ExecutionWorkbenchProps): ReactElement {
  const chat = useAgentSurfaceRuntimeContext({
    onOpenSettingsLocation: props.onOpenSettingsLocation,
  })
  const session = chat.chatRuntime.currentSession
  if (session.corrupted)
    return (
      <section
        aria-label={session.title}
        className="min-h-0 flex-1 overflow-auto p-4 text-muted-foreground"
      >
        {session.messages.map((message) => (
          <p key={message.id} className="mb-3 whitespace-pre-wrap">
            {message.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n')}
          </p>
        ))}
      </section>
    )
  return <WritableExecutionWorkbench {...props} chat={chat} />
}

function WritableExecutionWorkbench({
  chat,
  conversationRefreshKey,
  resources,
  onSelectFileProject,
  sidePanel,
  onOpenSettingsLocation,
  debugOpen = false,
  onDebugOpenChange,
}: ExecutionWorkbenchProps & {
  chat: ReturnType<typeof useAgentSurfaceRuntimeContext>
}): ReactElement {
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
  const browserEnabled = useFeatureEnabled(DesktopFeatureIds.browser)
  const openBrowser = useCallback(
    async (url: string): Promise<void> => {
      if (!browserEnabled || !featureCatalogStore.isEnabled(DesktopFeatureIds.browser)) {
        if (/^https?:\/\//iu.test(url)) window.open(url, '_blank', 'noopener,noreferrer')
        return
      }
      try {
        Result.unwrap(await rendererIpc.browser.enterBrowserSite(session.id, url))
        if (
          getDisplayedChatSession().id === session.id &&
          featureCatalogStore.isEnabled(DesktopFeatureIds.browser)
        )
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
    [browserEnabled, locale, messageLatest, session.id, tLatest]
  )
  const renderChat = (actions: ChatWorkspaceStageActions): ReactElement => (
    <ChatSessionPaneSurface
      capabilities={{
        composer,
        execution: {
          answerInteraction: chat.chatRuntime.answerInteraction,
        },
      }}
      composerControl={composer.control}
      conversation={conversation.conversationState}
      conversationRefreshKey={`${conversationRefreshKey}:${session.id}`}
      followLocked={conversation.followLocked}
      isLanding={conversation.isLanding}
      projectBound={projects.length > 0}
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      onOpenBrowserLink={openBrowser}
      onOpenProjectPath={actions.onOpenProjectPath}
      selectedWorkerThreadId={actions.selectedWorkerThreadId}
      onOpenWorkerThread={actions.onOpenWorkerThread}
      onOpenFileChange={
        actions.onOpenFileChange
          ? async (entry: FileChangeSummaryListEntry) => {
              const root = entry.rootPath
              if (root && root !== projectRoot && !(await onSelectFileProject(root))) return
              if (getDisplayedChatSession().id === session.id)
                await actions.onOpenFileChange?.(entry)
            }
          : undefined
      }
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
      onSelectFileProject={onSelectFileProject}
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
