import type { ChatSessionContextView, StreamExecutionGraphPayload } from '@velaros/core/types'

import { WorkerThreadEditorPanel } from '@components/chat/conversation/worker-threads/WorkerThreadEditorPanel'
import { ChatDebugPane } from '@components/chat/panes/ChatDebugPane'
import type {
  ChatRuntimeContextUsageEstimate,
  ChatRuntimeState,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkerThread,
} from '@hooks/chat'
import { downloadTextFile } from '@utils/dom/download.utils'
import { buildCrewDebugDownloadPackage } from '@/features/chat/crew-debug/buildCrewDebugDownloadPackage.pure'
import type { CrewDebugRunDetailHandoff } from '@/features/chat/crew-debug/buildCrewDebugPaneState.pure'
import { CrewDebugPaneSurface } from '@/features/chat/crew-debug/CrewDebugPaneSurface'
import type { CrewDebugSnapshot } from '@/features/chat/crew-debug/crewDebugTypes'
import { resolveCrewRunWorkerThreads } from '@/features/chat/crew-debug/crewRunWorkerThreads.pure'
import { useChatDebugPaneModel } from '@/features/chat/hooks/useChatDebugPaneModel'
import {
  buildChatDebugPaneState,
  chatDebugPaneConfigurationSlice,
  chatDebugPaneContextSlice,
  chatDebugPaneGovernanceSlice,
  chatDebugPanePresentationSlice,
  chatDebugPaneRuntimeSlice,
  chatDebugPaneSessionSlice,
} from '@/features/chat/surfaces/buildChatDebugPaneState.pure'

interface ChatDebugPaneSurfaceProps {
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workspaceRoot?: LooseOptional<string>
  open: boolean
  onOpenChange?: (open: boolean) => void
  onWidthExpandedChange?: (expanded: boolean) => void
  turnContexts: ChatTurnContextSnapshot[]
  trace: ChatTraceEvent[]
  workerThreads: ChatWorkerThread[]
  executionGraph?: LooseOptional<StreamExecutionGraphPayload>
  runtime: ChatRuntimeState
  isStreaming?: boolean
  goalMode?: boolean
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  onRestoreContextView?: (viewId: string) => void | Promise<any>
}

function buildCrewDebugDownloadFilename(snapshot: CrewDebugSnapshot): string {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const scope = snapshot.selectedScope.kind
  return `velaros-crew-debug-${snapshot.parentCrewSessionId}-${scope}-${timestamp}.json`
}

function renderWorkspaceCrewRunDetail({
  detail,
  sessionId,
  workspaceContextId,
  workerThreads,
}: {
  detail: CrewDebugRunDetailHandoff
  sessionId: string
  workspaceContextId?: LooseOptional<string>
  workerThreads: readonly ChatWorkerThread[]
}) {
  const runWorkerThreads = resolveCrewRunWorkerThreads(detail, workerThreads)

  return (
    <section data-crew-debug-run-worker-threads={detail.runId}>
      <div data-crew-debug-run-detail={detail.runId}>
        <span data-kind="lane-source-session-id">{detail.laneSourceSessionId}</span>
        <span data-kind="transcript-ref">{detail.transcriptRef}</span>
        <span data-kind="debug-ref">{detail.debugRef}</span>
        <span data-kind="envelope-ids">{detail.envelopeIds.join(',')}</span>
        <span data-kind="worker-thread-ids">{detail.workerThreadIds.join(',')}</span>
      </div>
      {runWorkerThreads.isEmpty ? (
        <div data-kind="worker-thread-detail-empty">No worker thread detail is available.</div>
      ) : (
        runWorkerThreads.map((thread) => (
          <WorkerThreadEditorPanel
            key={thread.threadId}
            sessionId={sessionId}
            workspaceContextId={workspaceContextId}
            thread={thread}
          />
        ))
      )}
    </section>
  )
}

export function ChatDebugPaneSurface({
  sessionId,
  workspaceContextId,
  workspaceRoot,
  open,
  onOpenChange,
  onWidthExpandedChange,
  turnContexts,
  trace,
  workerThreads,
  executionGraph = null,
  runtime,
  isStreaming = false,
  goalMode = false,
  lastContextUsageEstimate = null,
  contextView = null,
  contextViews = [],
  onRestoreContextView,
}: ChatDebugPaneSurfaceProps) {
  const debugPaneModel = useChatDebugPaneModel({
    open,
    sessionId,
    workspaceContextId,
    workspaceRoot,
  })
  const crewDebugSnapshot =
    debugPaneModel.workspaceCrewDebugSnapshot as unknown as Nullable<CrewDebugSnapshot>
  const downloadWorkspaceCrewDebugPackage = crewDebugSnapshot
    ? (): void => {
        downloadTextFile(
          buildCrewDebugDownloadFilename(crewDebugSnapshot),
          JSON.stringifyPretty(buildCrewDebugDownloadPackage(crewDebugSnapshot)),
          { mimeType: 'application/json;charset=utf-8' }
        )
      }
    : undefined

  return (
    <>
      {open && crewDebugSnapshot ? (
        <CrewDebugPaneSurface
          snapshot={crewDebugSnapshot}
          onStopInstance={debugPaneModel.stopWorkspaceCrewInstance}
          onSelectScope={debugPaneModel.selectWorkspaceCrewDebugScope}
          onDownloadPackage={downloadWorkspaceCrewDebugPackage}
          onRecoverSession={debugPaneModel.recoverWorkspaceCrewSession}
          onClearSession={debugPaneModel.clearWorkspaceCrewSession}
          onRetryEnvelope={debugPaneModel.retryWorkspaceCrewEnvelope}
          renderRunDetail={(detail) =>
            renderWorkspaceCrewRunDetail({ detail, sessionId, workspaceContextId, workerThreads })
          }
          stoppingInstanceIds={debugPaneModel.stoppingWorkspaceCrewInstanceIds}
          retryingEnvelopeIds={debugPaneModel.retryingWorkspaceCrewEnvelopeIds}
          recoveringSession={debugPaneModel.recoveringWorkspaceCrewSession}
          clearingSession={debugPaneModel.clearingWorkspaceCrewSession}
        />
      ) : null}
      <ChatDebugPane
        debug={buildChatDebugPaneState({
          presentation: chatDebugPanePresentationSlice({
            open,
            onOpenChange,
            onWidthExpandedChange,
          }),
          session: chatDebugPaneSessionSlice({
            sessionId,
            workspaceContextId,
            turnContexts,
            workerThreads,
          }),
          runtime: chatDebugPaneRuntimeSlice({
            trace,
            executionGraph,
            runtime,
            isStreaming,
          }),
          configuration: chatDebugPaneConfigurationSlice({
            goalMode,
          }),
          context: chatDebugPaneContextSlice({
            lastContextUsageEstimate,
            contextView,
            contextViews,
            retrievalIndexDiagnostics: debugPaneModel.retrievalIndexDiagnostics,
          }),
          governance: chatDebugPaneGovernanceSlice({
            activeContextGovernanceReport: debugPaneModel.activeContextGovernanceReport,
            pendingGovernanceSuggestionIds: debugPaneModel.pendingGovernanceSuggestionIds,
            onApplyGovernanceDecision: debugPaneModel.applyGovernanceDecision,
            onRestoreContextView,
          }),
        })}
      />
    </>
  )
}
