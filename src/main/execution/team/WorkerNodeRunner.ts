import {
  mapTeamWorkerRole,
  type PlanScheduler,
  type TeamBlackboard,
  type WorkerInstructions,
  type WriteLeaseCoordinator,
} from '@velaros/agent-runtime'

import { AppError } from '@shared/error'
import type {
  AgentConfig,
  ExecutionRecord,
  IntentEnvelope,
  PlanTaskDagContract,
  PlanTaskNode,
  TeamExecutionPhase,
  ToolExecutionApi,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import type { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import type { ExecutionEventBus } from '../Events'

import { type TeamStepBudget, type TeamWorkerExecutionResult,type ToolBroker } from './ToolBroker'

const WorkerThreadOutputMaxLength = 4000
const log = Log.tag('TeamWorkerNodeRunner')

function trimWorkerThreadOutput(text: string): string {
  const normalized = text.trim()
  if (normalized.length <= WorkerThreadOutputMaxLength) {
    return normalized
  }

  return `${normalized.slice(0, WorkerThreadOutputMaxLength).trimEnd()}\n...`
}

function buildWorkerThreadDag(
  node: PlanTaskNode,
  results: ReadonlyMap<string, TeamWorkerExecutionResult>,
  latestSummary: Nullable<string> = null
): PlanTaskDagContract {
  const contract =
    node.contract ??
    ({
      inputs: [node.objective],
      expectedOutputs: [node.artifactSchema],
      dependencies: [...node.dependsOn],
      artifactSchema: node.artifactSchema,
      summaryPrompt: '输出节点摘要、产物、阻塞点和下游交接事项。',
    })

  return {
    nodeId: node.id,
    inputs: [...contract.inputs],
    expectedOutputs: [...contract.expectedOutputs],
    dependencies: [...contract.dependencies],
    artifactSchema: contract.artifactSchema,
    summaryPrompt: contract.summaryPrompt,
    dependencySummaries: node.dependsOn
      .map((nodeId) => {
        const summary = results.get(nodeId)?.result.summary.trim()
        return summary ? { nodeId, summary } : null
      })
      .filter((entry): entry is { nodeId: string; summary: string } => !!entry),
    latestSummary,
  }
}

interface TeamWorkerNodeRunContext {
  /** 本次团队任务意图。 */
  intent: IntentEnvelope
  /** 最新用户任务摘要。 */
  taskSummary: string
  /** 当前执行记录。 */
  execution: ExecutionRecord
  /** 根任务 id，worker task 会挂在它下面。 */
  rootTaskId: Nullable<string>
  /** 执行 API，用于创建/开始/完成 task。 */
  executionApi: ToolExecutionApi
  /** worker 共享 Agent 配置。 */
  config: AgentConfig
  /** 父级 coding session，worker 完成后会 merge snapshot。 */
  codingSession: CodingSessionTracker
  /** 事件总线。 */
  events: ExecutionEventBus
  /** 已完成节点结果。 */
  results: Map<string, TeamWorkerExecutionResult>
  /** 节点间共享摘要黑板。 */
  blackboard: TeamBlackboard
  /** 本次 Team 执行共享的总步数预算。 */
  teamStepBudget: TeamStepBudget
}

/** 负责运行单个计划节点，并处理 retry、执行任务记录和写锁。 */
class WorkerNodeRunner {
  constructor(
    /** 把节点真正交给 Agent/工具执行。 */
    private readonly toolBroker: ToolBroker,
    /** workspace/system 写操作租约协调器。 */
    private readonly writeLeaseCoordinator: WriteLeaseCoordinator,
    /** 节点指令构建器。 */
    private readonly instructionBuilder: WorkerInstructions,
    /** 调度辅助，解析 phase 和 lease root。 */
    private readonly schedulingHelper: PlanScheduler
  ) {}

  /** 按节点 retryPolicy 执行节点。 */
  public async runNodeWithRetry(
    node: PlanTaskNode,
    context: TeamWorkerNodeRunContext
  ): Promise<TeamWorkerExecutionResult> {
    const startedAt = Date.now()
    const phase = this.schedulingHelper.resolvePhaseForNode(node)
    const maxAttempts = Math.max(1, node.retryPolicy.maxAttempts)
    let lastError: unknown = null
    log.info('team worker node start', {
      nodeId: node.id,
      workerType: node.workerType,
      maxAttempts,
    })

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const result = await this.runNode(node, phase, context)
        log.info('team worker node end', {
          nodeId: node.id,
          status: 'completed',
          attempt,
          durationMs: Date.now() - startedAt,
        })
        return result
      } catch (error) {
        lastError = error
        log.warn('team worker node attempt failed', {
          nodeId: node.id,
          attempt,
          maxAttempts,
          code: AppError.from(error).code,
        })
        if (attempt >= maxAttempts) {
          break
        }
        // retry 前重新发送 phase，UI 可看到节点仍处于对应阶段。
        context.events.emitState(ChatRuntimeEvents.phase(phase))
      }
    }

    log.warn('team worker node end', {
      nodeId: node.id,
      status: 'failed',
      maxAttempts,
      durationMs: Date.now() - startedAt,
    })
    throw lastError
  }

  /** 执行单个节点的一次尝试。 */
  private async runNode(
    node: PlanTaskNode,
    phase: TeamExecutionPhase,
    context: TeamWorkerNodeRunContext
  ): Promise<TeamWorkerExecutionResult> {
    // 指令里会包含上游节点摘要、任务目标、思考深度和黑板信息。
    const thinkingDepth = context.config.thinkingDepth ?? 'balanced'
    const taskInstruction = this.instructionBuilder.buildNodeInstruction(
      node,
      context.intent,
      context.taskSummary,
      context.results,
      thinkingDepth,
      context.blackboard
    )
    const workerRoleId = mapTeamWorkerRole(node.workerType)
    const executionTask = context.executionApi.createTask({
      title: node.title,
      instruction: taskInstruction,
      roleId: workerRoleId,
      workflowType: context.intent.workflowType,
      expectedOutput: node.kind === 'synthesize' ? 'conversation' : 'task-result',
      linkedPlanStepId: node.id,
      parentTaskId: context.rootTaskId,
    })
    const threadId = executionTask?.id ?? node.id

    if (executionTask) {
      context.executionApi.startTask(executionTask.id)
    }
    context.events.emitState(ChatRuntimeEvents.phase(phase))
    context.events.emitWorkerThread({
      kind: 'worker-thread',
      event: 'started',
      threadId,
      taskId: (toNullable(executionTask?.id)),
      nodeId: node.id,
      title: node.title,
      roleId: workerRoleId,
      phase,
      status: 'running',
      workspaceTarget: (toNullable(node.workspaceTarget)),
      dag: buildWorkerThreadDag(node, context.results, node.objective),
      timestamp: Date.now(),
      summary: node.objective,
    })

    const action = async () => {
      const workerEvents = context.events.forWorkerExecution({
        threadId,
        taskId: (toNullable(executionTask?.id)),
        nodeId: node.id,
        title: node.title,
        roleId: workerRoleId,
        phase,
        workspaceTarget: (toNullable(node.workspaceTarget)),
        dag: buildWorkerThreadDag(node, context.results, node.objective),
      })
      // ToolBroker 会创建 worker 独立 ToolContext 和模型路由。
      const result = await this.toolBroker.executeNode({
        node,
        instruction: taskInstruction,
        config: context.config,
        intent: context.intent,
        executionApi: context.executionApi,
        events: workerEvents,
        teamStepBudget: context.teamStepBudget,
      })
      // worker 对代码会话的修改/验证状态需要回并到父级 session。
      context.codingSession.mergeSnapshot(result.codingSnapshot)
      if (executionTask) {
        context.executionApi.completeTask(executionTask.id, result.result.summary)
      }
      context.events.emitWorkerThread({
        kind: 'worker-thread',
        event: 'output',
        threadId,
        taskId: (toNullable(executionTask?.id)),
        nodeId: node.id,
        title: node.title,
        roleId: workerRoleId,
        phase,
        status: 'running',
        workspaceTarget: (toNullable(node.workspaceTarget)),
        dag: buildWorkerThreadDag(node, context.results, result.result.summary),
        timestamp: Date.now(),
        text: trimWorkerThreadOutput(result.rawText),
        summary: result.result.summary,
      })
      context.events.emitWorkerThread({
        kind: 'worker-thread',
        event: 'completed',
        threadId,
        taskId: (toNullable(executionTask?.id)),
        nodeId: node.id,
        title: node.title,
        roleId: workerRoleId,
        phase,
        status: 'completed',
        workspaceTarget: (toNullable(node.workspaceTarget)),
        dag: buildWorkerThreadDag(node, context.results, result.result.summary),
        timestamp: Date.now(),
        summary: result.result.summary,
      })
      return result
    }

    try {
      // mutate 节点涉及写操作，需要按 workspaceRoot/scope 串行化。
      return node.kind === 'mutate'
        ? await this.writeLeaseCoordinator.runWithLease(
            this.schedulingHelper.resolveNodeLeaseRoot(node, context.execution.workspaceRoot),
            node.writeScope,
            executionTask?.id ?? node.id,
            action
          )
        : await action()
    } catch (error) {
      const message = AppError.getMessage(error)
      if (executionTask) {
        context.executionApi.failTask(executionTask.id, message)
      }
      context.events.emitWorkerThread({
        kind: 'worker-thread',
        event: 'failed',
        threadId,
        taskId: (toNullable(executionTask?.id)),
        nodeId: node.id,
        title: node.title,
        roleId: workerRoleId,
        phase,
        status: 'failed',
        workspaceTarget: (toNullable(node.workspaceTarget)),
        dag: buildWorkerThreadDag(node, context.results, message),
        timestamp: Date.now(),
        error: message,
      })
      throw error
    }
  }
}

export { WorkerNodeRunner }
export type { TeamWorkerNodeRunContext }
export { WorkerNodeRunner as TeamWorkerNodeRunner }
