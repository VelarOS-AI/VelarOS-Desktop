/** 将一次独立执行投影到主聊天的消息、脚本卡和运行标记，不改写普通聊天会话。 */
import type { ChatDebugTurn, ScheduledTaskRun } from '@velaros/ipc'

import type { ConversationView, ConversationWorkerThread } from '@velaros-ai/ui/conversation'
import type { ContentBlock, ScriptExecutionBlock } from '@velaros-ai/ui/conversation/contracts'

import { scheduledTaskSessionId } from '@shared/ScheduledTaskSchedule'
import { createRuntimeState } from '@/hooks/chat/state/session/chatSessionFactories'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'
import { projectScriptExecutionBlockForUi } from '@/runtime/conversation/scriptExecutionProjection'

type Execution = ChatDebugTurn['executions'][number]

export function taskScriptBlock(
  turnId: string,
  execution: Execution,
  active: boolean
): ScriptExecutionBlock {
  const { status } = execution
  return projectScriptExecutionBlockForUi({
    type: 'script-execution',
    turnId,
    id: execution.executionId,
    kind: execution.kind,
    status:
      status === 'unknown' || (!active && (status === 'running' || status === 'queued'))
        ? 'cancelled'
        : status,
    language: execution.language === 'other' ? undefined : execution.language,
    processOutput: execution.processOutput,
    processOutputTruncated: execution.processOutputTruncated,
    source: execution.source,
    sourceTruncated: execution.sourceTruncated,
    error: execution.failure?.message ?? null,
    durationMs: execution.durationMs,
    calls: execution.calls.map(({ truncated, ...call }) => ({
      ...call,
      inputTruncated: truncated,
      outputTruncated: truncated,
    })),
  })
}

function threadStatus(
  agent: ChatDebugTurn['agents'][number],
  active: boolean
): ConversationWorkerThread['status'] {
  if (agent.error || agent.status === 'failed') return 'failed'
  if (agent.status === 'completed' || agent.answer) return 'completed'
  if (agent.status === 'cancelled' || agent.status === 'aborted' || !active) return 'aborted'
  return 'running'
}

export function taskRunConversation(
  run: ScheduledTaskRun,
  turns: ChatDebugTurn[],
  branch: Nullable<string>,
  branchActive: boolean,
  runningLabel: string
): ConversationView {
  const sessionId = branch ?? scheduledTaskSessionId(run.id)
  const active = run.status === 'running' && (!branch || branchActive)
  const runtime = createRuntimeState()
  if (branch) runtime.status = active ? 'running' : 'idle'
  else
    runtime.status =
      run.status === 'cancelled' || run.status === 'interrupted' ? 'aborted' : run.status
  runtime.lastError = !branch && run.status === 'failed' ? (run.text ?? null) : null
  runtime.lastRunStartedAt = run.startedAt
  runtime.lastRunFinishedAt = run.finishedAt ?? null
  runtime.completedTurns = turns.filter((turn) => turn.response !== null).length
  const messages: ConversationView['messages'] = []
  if (!branch && run.prompt)
    messages.push({
      id: sessionId + ':input',
      role: 'user',
      blocks: [{ type: 'text', text: run.prompt }],
      timestamp: run.startedAt,
    })
  const blocks: ContentBlock[] = []
  const workerThreads: ConversationWorkerThread[] = []
  // 聊天页将最后一张工具卡之前的文字收进「已处理」，最终答复始终放在执行过程之后。
  // 主进程的结果可能包含各回合的可见旁白。保留原始顺序，只把末条答复移到最后。
  const accepted = turns.filter((turn) => turn.response === 'accepted' && turn.message?.trim())
  const last = accepted.at(-1)
  const answer = !branch && run.status !== 'failed' ? run.text?.trim() : undefined
  const joined = accepted.map((turn) => turn.message.trim()).join('\n\n')
  const finalAnswer = answer && joined === answer ? last?.message : answer
  for (const turn of turns) {
    const script = (execution: Execution): ScriptExecutionBlock =>
      taskScriptBlock(turn.turnId, execution, active)
    blocks.push(...turn.executions.filter((item) => item.kind === 'observe').map(script))
    if (
      turn.message &&
      turn.response === 'accepted' &&
      !(turn === last && turn.message.trim() === finalAnswer?.trim())
    )
      blocks.push({ type: 'text', text: turn.message, turnId: turn.turnId, segmentId: turn.turnId })
    blocks.push(...turn.executions.filter((item) => item.kind === 'execute').map(script))
    for (const agent of turn.agents) {
      workerThreads.push({
        threadId: agent.sessionId,
        anchorId: turn.executions.at(-1)?.executionId,
        title: agent.title ?? agent.task,
        agentName: agent.profile,
        phase: null,
        status: threadStatus(agent, active),
        subagentType: agent.profile,
        model: null,
        startedAt: run.startedAt,
        updatedAt: run.finishedAt ?? run.startedAt,
        input: agent.task,
        output: agent.answer,
        error: agent.error,
        messages: [],
      })
    }
  }
  if (finalAnswer) blocks.push({ type: 'text', text: finalAnswer })
  const assistantId = sessionId + ':output'
  if (blocks.length)
    messages.push({
      id: assistantId,
      role: 'assistant',
      blocks,
      timestamp: run.finishedAt ?? run.startedAt,
    })
  runtime.teamPhase = active
    ? blocks.some((block) => block.type === 'script-execution' && block.status === 'running')
      ? 'executing'
      : 'requesting-model'
    : null
  const messageRunMarkers: ConversationView['messageRunMarkers'] = []
  if (
    !branch &&
    blocks.length &&
    run.finishedAt !== undefined &&
    runtime.status !== 'running' &&
    runtime.status !== 'idle'
  ) {
    messageRunMarkers.push({
      messageId: assistantId,
      status: runtime.status,
      detail: runtime.lastError,
      turnCount: turns.length || null,
      turnKind: turns.length ? 'totalTurns' : null,
      startedAt: run.startedAt,
      durationMs: Math.max(0, run.finishedAt - run.startedAt),
      timestamp: run.finishedAt,
    })
  }
  return {
    sessionId,
    activeMemberSessionId: sessionId,
    supportsProjectFiles: false,
    messages,
    messageRunMarkers,
    workerThreads,
    runtime: projectConversationRuntimeForUi(runtime),
    isStreaming: active,
    streamingAssistantMessageId: active && blocks.length ? assistantId : undefined,
    hasStreamingThinkingBlock: false,
    runningLabel,
  }
}
