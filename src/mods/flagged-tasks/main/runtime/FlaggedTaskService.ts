/**
 * FlaggedTaskService — 建议任务的权威服务：登记、去重、并行修复调度。
 *
 * Agent（主 Agent 或子 Agent）干活时用 `task:flag` 把界外发现沉淀成建议任务
 * 条目（SQLite，按 workspaceRoot 归档）；聊天流内落一张记录卡，**采纳/忽略
 * 就在那张卡上**（Chat_FlaggedTaskAccept / Chat_FlaggedTaskDismiss）。批量采纳与
 * 回放属于将来的项目问题收集面板，但决策出口不依赖它上线。
 *
 * 修复执行照定时任务的无头模式在派生会话中运行；批量采纳时按**文件集冲突
 * 感知调度**并行：同一项目内声明文件集不相交的修复并行执行，相交或未声明
 * 文件的串行排队；全局并发受 {@link MaxConcurrentFixes} 约束。执行过程
 * transcript 终态落库供 workbench 回放；状态翻转经 IPC 推送。
 */
import { createHash } from 'node:crypto'

import type { SoloExecutionService } from '@velaros-ai/agent'
import { ExecutionEventBus } from '@velaros-ai/agent'
import type { StreamWorkerThreadPayload } from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import { isEmpty, isString, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ModelMessage } from 'ai'

import { type FlaggedTaskDetail, FlaggedTaskSessionPrefix } from '@velaros/ipc'
import {
  type FlaggedTaskRecord,
  type FlaggedTaskStatus,
  type FlaggedTaskSuggestion,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { DesktopAgentRunnerConfig } from '../../../../main/agent/unattended/AgentConfig'
import {
  createDesktopAgentModelSelection,
  hasDesktopAgentModelSelection,
} from '../../../../main/agent/unattended/AgentConfig'
import { UnattendedRunTranscriptRecorder } from '../../../../main/agent/unattended/UnattendedRunTranscriptRecorder'
import type { UnattendedTaskChatStreamSink } from '../../../../main/agent/unattended/UnattendedTaskChatStream'
import { resolveUnattendedRunToolPolicy } from '../../../../main/agent/unattended/UnattendedTaskToolPolicy'
import type { ConfigServiceApi } from '../../../../main/platform/application/services/ConfigService'
import { typedIpc } from '../../../../main/platform/adapters/ipc'
import type { ExecutionChatConfigResolver } from '../../../../main/platform/domain/rules/ModelExecutionChatConfig'
import { FlaggedTaskRepository } from '../storage/FlaggedTaskRepository'

const log = Log.tag('FlaggedTaskService')

/** 单来源会话未决条目上限：防滥用，超出后 flag 请求被温和拒绝。 */
const MaxPendingSuggestionsPerSession = 6
/** 修复执行的全局并发上限（对齐子 agent 并发默认值）。 */
const MaxConcurrentFixes = 4
/** 执行结论摘要的展示上限。 */
const MaxSummaryChars = 600
interface FlaggedTaskWorkspaceRuntime {
  getActiveRootPath(sessionId: string): Nullable<string>
  runWithRootOverride?(
    sessionId: string,
    rootPath: string,
    action: () => Promise<void>
  ): Promise<void>
}

interface FlagInput {
  title: string
  tldr: string
  prompt: string
  files: string[]
}

interface FlagOutcome {
  accepted: boolean
  suggestion?: FlaggedTaskSuggestion
  /** 指纹去重命中：同一问题已在库中。 */
  duplicateOf?: FlaggedTaskSuggestion
  reason?: string
}

/** 同一 workspaceRoot 的修复调度车道。 */
interface RootLane {
  /** 正在运行的修复占用的（归一化）文件集。 */
  runningFiles: Set<string>
  /** 未声明文件的修复独占整条车道。 */
  runningExclusive: boolean
  runningCount: number
  queue: string[]
}

export class FlaggedTaskService {
  readonly #lanes = new Map<string, RootLane>()
  #globalRunning = 0
  #recovered = false

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly configService: ConfigServiceApi,
    private readonly workspaceRuntime: FlaggedTaskWorkspaceRuntime,
    private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver,
    private readonly repository: FlaggedTaskRepository = new FlaggedTaskRepository(),
    private readonly stream?: UnattendedTaskChatStreamSink
  ) {}

  /** agent 沉淀一个发现；指纹重复合并计数，超未决上限温和拒绝。 */
  public async flag(sessionId: string, input: FlagInput): Promise<FlagOutcome> {
    this.#recoverInterruptedRuns()
    const workspaceRoot = this.workspaceRuntime.getActiveRootPath(sessionId)
    const fingerprint = buildFingerprint(workspaceRoot, input.title)

    const existing = this.repository.findOpenByFingerprint(fingerprint)
    if (existing) {
      const bumped = this.repository.incrementDuplicateCount(existing.suggestion.id, Date.now())
      if (bumped) this.#broadcast(bumped)
      return {
        accepted: false,
        duplicateOf: existing.suggestion,
        reason: `同一问题已登记为改进项（「${existing.suggestion.title}」，已被发现 ${
          (bumped ?? existing).duplicateCount + 1
        } 次），本次不再重复登记。继续当前任务。`,
      }
    }

    const pendingCount = this.repository.countPendingBySourceSession(sessionId)
    if (pendingCount >= MaxPendingSuggestionsPerSession)
      return {
        accepted: false,
        reason: `当前会话已沉淀 ${pendingCount} 个未决问题，先等用户处理再登记新的；也检查是否把同一发现重复上报了。`,
      }

    const suggestion: FlaggedTaskSuggestion = {
      id: crypto.randomUUID(),
      title: input.title,
      tldr: input.tldr,
      prompt: input.prompt,
      files: input.files,
      workspaceRoot,
      space: workspaceRoot ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
      createdAt: Date.now(),
    }
    const record: FlaggedTaskRecord = {
      suggestion,
      sessionId,
      status: 'pending',
      summary: null,
      duplicateCount: 0,
      updatedAt: Date.now(),
    }
    this.repository.insert(record, fingerprint)
    this.#broadcast(record)
    return { accepted: true, suggestion }
  }

  public async listBySourceSession(sessionId: string): Promise<FlaggedTaskRecord[]> {
    this.#recoverInterruptedRuns()
    return this.repository.listBySourceSession(sessionId)
  }

  public async listAll(): Promise<FlaggedTaskRecord[]> {
    this.#recoverInterruptedRuns()
    return this.repository.listAll()
  }

  public async listByWorkspaceRoot(workspaceRoot: Nullable<string>): Promise<FlaggedTaskRecord[]> {
    this.#recoverInterruptedRuns()
    return this.repository.listByWorkspaceRoot(workspaceRoot ?? null)
  }

  public async getDetail(taskId: string): Promise<FlaggedTaskDetail> {
    const record = this.repository.get(taskId)
    if (!record) throw new AppError('NOT_FOUND', '改进项不存在或已被清理。')
    return { record, transcript: this.repository.getTranscript(taskId) }
  }

  public async dismiss(taskId: string): Promise<FlaggedTaskRecord> {
    const record = this.repository.get(taskId)
    if (!record) throw new AppError('NOT_FOUND', '改进项不存在或已被清理。')
    if (record.status !== 'pending') return record
    return this.#transition(taskId, 'dismissed', null)
  }

  public async restore(taskId: string): Promise<FlaggedTaskRecord> {
    const record = this.repository.get(taskId)
    if (!record) throw new AppError('NOT_FOUND', '改进项不存在或已被清理。')
    if (record.status !== 'dismissed') return record
    return this.#transition(taskId, 'pending', null)
  }

  public async accept(taskId: string): Promise<FlaggedTaskRecord> {
    const records = await this.acceptMany([taskId])
    const record = records[0]
    if (!record) throw new AppError('NOT_FOUND', '改进项不存在或已被清理。')
    return record
  }

  /**
   * 批量采纳：全部先落 queued，再按车道调度。
   * 文件集不相交的修复并行执行；相交或未声明文件的自动串行。
   */
  public async acceptMany(taskIds: string[]): Promise<FlaggedTaskRecord[]> {
    this.#recoverInterruptedRuns()
    const results: FlaggedTaskRecord[] = []
    for (const taskId of taskIds) {
      const record = this.repository.get(taskId)
      if (!record) continue
      if (record.status !== 'pending') {
        results.push(record)
        continue
      }
      const queued = this.#transition(taskId, 'queued', null)
      results.push(queued)
      const lane = this.#laneFor(queued.suggestion.workspaceRoot)
      lane.queue.push(taskId)
    }
    this.#pumpAllLanes()
    return results
  }

  // ─── 车道调度 ───────────────────────────────────────────────────────────────
  //
  // 并发模型：**每 workspaceRoot 一条车道**，车道内按「声明文件集是否相交」决定能否并行，
  // 车道之间只共享一个全局配额 `MaxConcurrentFixes`。
  //
  // 不变量（破一条就会出现"两个修复同时改一个文件"或"队列永久卡死"）：
  // 1. `runningFiles` 里每个文件同时最多属于一个在跑的修复——由 `#canStartInLane` 的相交判断
  //    保证，所以释放时可以直接 `delete` 而不需要引用计数。
  // 2. **未声明文件的修复独占整条车道**（`runningExclusive`）。理由：不知道它要动什么，
  //    就必须假设它会动一切。它自己也要等车道跑空（`runningCount === 0`）才起步。
  // 3. 占用与释放必须严格配对：占用在 `#startRun`，释放只在 `#run` 的 `finally`。
  //    因此**任何可能抛出的动作都不能夹在"已占用"与"promise 已创建"之间**（见 `#startRun`）。
  // 4. `#pumpAllLanes` 在每次释放后重跑：释放的文件可能解锁的是**别的**车道里排队的任务。
  //
  // 已知非缺陷取舍：`#lanes` 只增不删（按 workspaceRoot 计，量级等于用户开过的项目数），
  // 且 `#pumpAllLanes` 按插入序发配额（先建的车道优先），不做公平轮转——修复是用户逐个采纳的
  // 低频操作，为它引入调度器不值当。

  #laneFor(workspaceRoot: Nullable<string>): RootLane {
    const key = workspaceRoot ?? '#no-root'
    let lane = this.#lanes.get(key)
    if (!lane) {
      lane = { runningFiles: new Set(), runningExclusive: false, runningCount: 0, queue: [] }
      this.#lanes.set(key, lane)
    }
    return lane
  }

  #pumpAllLanes(): void {
    for (const lane of this.#lanes.values()) this.#pumpLane(lane)
  }

  #pumpLane(lane: RootLane): void {
    while (this.#globalRunning < MaxConcurrentFixes) {
      const nextIndex = lane.queue.findIndex((taskId) => this.#canStartInLane(lane, taskId))
      if (nextIndex < 0) return
      const [taskId] = lane.queue.splice(nextIndex, 1)
      const record = this.repository.get(taskId!)
      if (!record || record.status !== 'queued') continue
      this.#startRun(lane, record)
    }
  }

  #canStartInLane(lane: RootLane, taskId: string): boolean {
    if (lane.runningExclusive) return false
    const record = this.repository.get(taskId)
    if (!record) return true
    const files = normalizeFiles(record.suggestion.files)
    // 未声明文件：独占车道，等到车道空闲。
    if (isEmpty(files)) return lane.runningCount === 0
    return files.every((file) => !lane.runningFiles.has(file))
  }

  #startRun(lane: RootLane, record: FlaggedTaskRecord): void {
    const files = normalizeFiles(record.suggestion.files)
    const exclusive = isEmpty(files)

    // 顺序铁律：**先做可能失败的状态翻转，再占车道与全局配额**。
    // 反过来写（旧形状）时，`#transition` 里的 SQLite 写或 IPC 广播一旦抛出，异常会顺着
    // `#pumpLane` → `#pumpAllLanes` 逃走，而释放逻辑挂在 `#run` 的 finally 上——那条 promise
    // 根本没被创建。结果是 `#globalRunning` 与 `lane.runningFiles` 被永久占住，
    // 整个修复队列此后再也调度不动，且没有任何报错指向真正的原因。
    const running = this.#transition(record.suggestion.id, 'running', null)

    lane.runningCount += 1
    lane.runningExclusive = lane.runningExclusive || exclusive
    files.forEach((file) => lane.runningFiles.add(file))
    this.#globalRunning += 1

    void this.#run(running)
      .catch((error) => {
        log.error('建议任务执行意外失败', {
          taskId: record.suggestion.id,
          error: AppError.getMessage(error),
        })
        // 终态提交失败时保留原记录与恢复日志；不得另写一份缺少正文的终态并广播。
      })
      .finally(() => {
        lane.runningCount -= 1
        if (exclusive) lane.runningExclusive = false
        files.forEach((file) => lane.runningFiles.delete(file))
        this.#globalRunning -= 1
        this.#pumpAllLanes()
      })
  }

  // ─── 无头执行 ───────────────────────────────────────────────────────────────

  async #run(record: FlaggedTaskRecord): Promise<void> {
    const { suggestion } = record
    const config = this.#buildAgentConfig(suggestion)
    if (!hasDesktopAgentModelSelection(config)) {
      this.#transition(suggestion.id, 'failed', '尚未配置模型供应商或模型，无法执行修复。')
      return
    }
    const abortController = new AbortController()
    const sourceSessionId = `${FlaggedTaskSessionPrefix}${suggestion.id}`
    const recorder = new UnattendedRunTranscriptRecorder()
    const summaryRecorder = createSummaryRecorder()
    const recovery = this.stream?.start(sourceSessionId, (error) => abortController.abort(error))
    this.#emitWorkerLifecycle(record, sourceSessionId, 'started', 'running', Date.now(), null)
    const streamBus = this.stream
      ? new ExecutionEventBus({
          agent: (event) => this.stream?.emitAgent(sourceSessionId, event),
          state: (event) => this.stream?.emitRuntime(sourceSessionId, event),
        })
      : ExecutionEventBus.noop()
    const events = streamBus
      .forWorkerExecution({
        threadId: suggestion.id,
        activationId: suggestion.id,
        taskId: suggestion.id,
        title: suggestion.title,
      })
      .withAgentTap((event) => {
        // transcript 与摘要都是旁路记录，绝不让记录失败打断执行。
        try {
          recorder.handle(event)
          summaryRecorder.handle(event)
        } catch (tapError) {
          log.warn('建议任务 transcript 记录失败', { error: AppError.getMessage(tapError) })
        }
      })
    const messages: ModelMessage[] = [{ role: 'user', content: this.#buildTaskPrompt(suggestion) }]
    let status: 'completed' | 'failed' = 'completed'
    let summary: string

    try {
      const runAction = async (): Promise<void> => {
        await this.soloExecutionService.run({
          sourceSessionId,
          messages,
          config,
          abortSignal: abortController.signal,
          events,
        })
      }
      if (suggestion.workspaceRoot && this.workspaceRuntime.runWithRootOverride) {
        await this.workspaceRuntime.runWithRootOverride(
          sourceSessionId,
          suggestion.workspaceRoot,
          runAction
        )
      } else {
        await runAction()
      }
      abortController.signal.throwIfAborted()
      summary = summaryRecorder.read() ?? '执行完成，但 agent 未产出文字结论。'
    } catch (error) {
      // arch-guard:silent-catch-ok 执行错误在下方与 transcript 一起提交为 failed，非静默。
      status = 'failed'
      summary = AppError.getMessage(error)
    }
    const receipt = this.repository.finishRun({
      taskId: suggestion.id,
      status,
      summary: summary.slice(0, MaxSummaryChars),
      blocks: recorder.getBlocks(),
      updatedAt: Date.now(),
    })
    this.#broadcast(receipt.record)
    this.#emitWorkerLifecycle(
      receipt.record,
      sourceSessionId,
      status,
      status,
      Date.now(),
      receipt.record.summary
    )
    this.stream?.emitRuntime(
      sourceSessionId,
      status === 'completed' ? ChatRuntimeEvents.done() : ChatRuntimeEvents.error(summary)
    )
    // owner 已在同一事务保存正文与终态；仍在本轮车道内完成确认。
    try {
      await recovery?.confirmPersisted()
    } catch (error) {
      log.warn('建议任务恢复日志确认失败，保留未确认内容', { taskId: suggestion.id, error })
    }
  }

  #emitWorkerLifecycle(
    record: FlaggedTaskRecord,
    sourceSessionId: string,
    event: Extract<StreamWorkerThreadPayload['event'], 'started' | 'completed' | 'failed'>,
    status: NonNullable<StreamWorkerThreadPayload['status']>,
    timestamp: number,
    detail: Nullable<string>
  ): void {
    this.stream?.emitAgent(sourceSessionId, {
      type: 'worker-thread',
      payload: {
        kind: 'worker-thread',
        event,
        threadId: record.suggestion.id,
        activationId: record.suggestion.id,
        taskId: record.suggestion.id,
        nodeId: null,
        title: record.suggestion.title,
        agentName: null,
        roleId: null,
        phase: null,
        status,
        capabilityTarget: null,
        dag: null,
        timestamp,
        input: event === 'started' ? record.suggestion.prompt : undefined,
        summary: detail,
        error: status === 'failed' || status === 'aborted' ? detail : null,
        model: null,
        mode: 'async',
      },
    })
  }

  /** 无人值守运行配方：精确工具白名单（`UnattendedTaskToolPolicy`）、never-ask、unattended surface。 */
  #buildAgentConfig(suggestion: FlaggedTaskSuggestion): DesktopAgentRunnerConfig {
    const chatConfig = this.resolveExecutionChatConfig(
      this.configService.chatConfig,
      this.configService.systemConfig,
      {}
    )
    const space = suggestion.space ?? WorkspaceSpaceKind.System
    const toolPolicy = resolveUnattendedRunToolPolicy({
      space,
      promptFeatures: [],
      executionModes: [],
    })
    return {
      modelSelection: createDesktopAgentModelSelection(chatConfig),
      scope: space,
      thinkingDepth: this.configService.systemConfig.thinkingDepth,
      permissionConfirmationMode: 'never-ask',
      unattended: true,
      executionIsolationEnabled: false,
      promptFeatures: toolPolicy.promptFeatures,
      goalMode: false,
      tools: toolPolicy.tools,
      browserActionPolicy: toolPolicy.browserActionPolicy,
      agentSurfaceId: 'unattended',
    }
  }

  #buildTaskPrompt(suggestion: FlaggedTaskSuggestion): string {
    return [
      '当前运行上下文：VelarOS 改进项处理（用户启动了一条 Agent 顺手发现的项目问题）。',
      '这不是普通聊天；请按无人值守任务执行，不要向用户提问。',
      `任务标题：${suggestion.title}`,
      suggestion.workspaceRoot ? `关联工作区目录：${suggestion.workspaceRoot}` : null,
      !isEmpty(suggestion.files)
        ? `声明涉及文件（改动尽量控制在此范围内，超出范围前先确认必要性）：\n${suggestion.files.map((file) => `- ${file}`).join('\n')}`
        : null,
      '',
      '任务描述（自包含，按此执行）：',
      suggestion.prompt,
      '',
      '硬要求：',
      '1. 改动保持最小，只做任务描述里的事。',
      '2. 修复完成后必须验证（类型检查/构建/或任务描述给出的完成判据），验证不过不要宣称完成。',
      '3. 最后一段话给出简短结论：做了什么改动、验证结果如何。这段话会展示在改进项上。',
    ]
      .filter((line): line is string => line !== null)
      .join('\n')
  }

  #transition(
    taskId: string,
    status: FlaggedTaskStatus,
    summary: Nullable<string>
  ): FlaggedTaskRecord {
    const record = this.repository.updateStatus(
      taskId,
      status,
      summary ? summary.slice(0, MaxSummaryChars) : null,
      Date.now()
    )
    this.#broadcast(record)
    return record
  }

  #broadcast(record: FlaggedTaskRecord): void {
    typedIpc.renderer.broadcast(IpcChannel.Chat_FlaggedTaskChanged, {
      sessionId: record.sessionId,
      workspaceRoot: record.suggestion.workspaceRoot,
      record,
    })
  }

  /** 惰性一次性回灌：把上次进程终止时中断的 queued/running 落为 failed。 */
  #recoverInterruptedRuns(): void {
    if (this.#recovered) return
    this.#recovered = true
    try {
      this.repository.failInterruptedRuns(Date.now())
    } catch (error) {
      log.warn('建议任务启动回灌失败', { error: AppError.getMessage(error) })
    }
  }
}

function buildFingerprint(workspaceRoot: Nullable<string>, title: string): string {
  const normalizedTitle = title.toLowerCase().replaceAll(/\s+/gu, ' ').trim()
  return createHash('sha256')
    .update(`${workspaceRoot ?? ''}\n${normalizedTitle}`)
    .digest('hex')
}

function normalizeFiles(files: string[]): string[] {
  return [...new Set(files.map((file) => file.trim()).filter((file) => !!file))]
}

/** 累积无头执行的文本输出，取最后一段作为展示给用户的结论摘要。 */
function createSummaryRecorder(): {
  handle: (event: { type: string; [key: string]: unknown }) => void
  read: () => Nullable<string>
} {
  const segments: string[] = []
  let activeText = false
  return {
    handle: (event) => {
      if (event.type === 'text-delta' && isString(event.text)) {
        if (isEmpty(event.text)) return
        if (!activeText) {
          segments.push(event.text)
          activeText = true
        } else {
          segments[segments.length - 1] += event.text
        }
        return
      }
      if (event.type !== 'reasoning-delta') activeText = false
    },
    read: () => {
      const last = segments.findLast((segment) => segment.trim() !== '')
      return last ? last.trim() : null
    },
  }
}
