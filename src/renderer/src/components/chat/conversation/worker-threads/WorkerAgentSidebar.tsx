/** 把同一个子 Agent 的历次任务放进同一张卡。 */
import { type ReactElement, useMemo } from 'react'
import type { ProjectRootEntry } from '@velaros/ipc'

import type { ChatWorkspaceStageFileActions } from '@/features/chat/surfaces/chatWorkspaceStageFileActions'
import type { ChatWorkerThread } from '@/hooks/chat/runtime/models/chatTypes'
import { projectConversationWorkerThreadForUi } from '@/runtime/conversation/projectProductConversationForUi'

import { WorkerThreadEditorPanel } from './WorkerThreadEditorPanel'
import { WorkerThreadPanel } from './WorkerThreadPanel'

interface WorkerAgentSidebarProps {
  sessionId: string
  threads: ChatWorkerThread[]
  selectedThreadId: Nullable<string>
  onSelectThread(id: Nullable<string>): void
  scrollRequest: number
  projectRoot: Nullable<string>
  projectRoots: ProjectRootEntry[]
  fileActions: ChatWorkspaceStageFileActions
  onOpenBrowserLink(url: string): Promise<void>
}

export function WorkerAgentSidebar({
  sessionId,
  threads,
  selectedThreadId,
  onSelectThread,
  scrollRequest,
  projectRoot,
  projectRoots,
  fileActions,
  onOpenBrowserLink,
}: WorkerAgentSidebarProps): Nullable<ReactElement> {
  const agents = useMemo(() => {
    const historyByAgent = new Map<string, ChatWorkerThread[]>()
    for (const thread of threads) {
      const history = historyByAgent.get(thread.agentId)
      if (history) history.push(thread)
      else historyByAgent.set(thread.agentId, [thread])
    }
    for (const history of historyByAgent.values()) history.sort((a, b) => a.startedAt - b.startedAt)
    const cards = Array.from(historyByAgent, ([agentId, history]) => ({
      ...projectConversationWorkerThreadForUi(history.at(-1)!),
      threadId: agentId,
    }))
    return { cards, historyByAgent }
  }, [threads])
  const selectedAgentId = threads.find((thread) => thread.threadId === selectedThreadId)?.agentId

  return (
    <WorkerThreadPanel
      sessionId={sessionId}
      threads={agents.cards}
      variant="side"
      selectedThreadId={selectedAgentId}
      sidebar={{
        scrollRequest,
        onSelectThread: (agentId) => {
          onSelectThread(agentId ? agents.historyByAgent.get(agentId)!.at(-1)!.threadId : null)
        },
        renderDetail: (card) =>
          agents.historyByAgent
            .get(card.threadId)!
            .map((thread) => (
              <WorkerThreadEditorPanel
                key={thread.threadId}
                sessionId={sessionId}
                thread={projectConversationWorkerThreadForUi(thread)}
                activationOnly
                activeProjectRoot={projectRoot}
                projectRoots={projectRoots}
                onOpenBrowserLink={onOpenBrowserLink}
                onOpenFileChange={fileActions.onOpenFileChange}
                onOpenProjectPath={fileActions.onOpenProjectPath}
                onReviewFileChanges={fileActions.onReviewFileChanges}
              />
            )),
      }}
    />
  )
}
