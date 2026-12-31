import { reviewMetrics } from '@velaros-ai/host-runtime/TaskScheduler'
import { recordSkillActions } from '@velaros-ai/host-runtime/SkillCapture'
import { ConversationReviews } from './ConversationReviews'
import { prepareSkillCapture } from '../services/SkillCapture'
import { randomUUID } from 'node:crypto'
import { isAbsolute, join, relative, sep } from 'node:path'

import type {
  ChatDebugTracePage,
  ChatDebugTraceRequest,
  ChatSendRequest,
  Person,
} from '@velaros/ipc'
import type { ChatStreamNoticeEvent, StreamStatePayload } from '@velaros/ipc/protocol'

import { ConversationAgentBoard } from '@velaros-ai/host-runtime/ConversationAgents'
import { ConversationLifecycle } from '@velaros-ai/host-runtime/ConversationLifecycle'
import { ConversationCommandOutputBoard } from '@velaros-ai/host-runtime/ConversationCommandOutput'
import {
  ConversationActivityNotice,
  type ConversationActivity,
  ConversationAgentNotice,
  ConversationCommandOutputNotice,
  ConversationInteractionNotice,
  ConversationScriptNotice,
  ConversationTextNotice,
  ConversationThinkingNotice,
  ConversationWidgetNotice,
} from '@velaros-ai/host-runtime/ConversationContracts'
import {
  awaitingState,
  ConversationInteractionBoard,
  interactionKind,
  platformAnswer,
} from '@velaros-ai/host-runtime/ConversationInteractions'
import { ConversationScriptBoard } from '@velaros-ai/host-runtime/ConversationScripts'
import { ConversationTextBoard } from '@velaros-ai/host-runtime/ConversationText'
import { ConversationThinkingBoard } from '@velaros-ai/host-runtime/ConversationThinking'
import { ConversationRunTraces } from '@velaros-ai/host-runtime/ConversationTraceQueue'
import type { SessionsSpacePort } from '@velaros-ai/capabilities/sessions'
import { createSessionTaskHistory, type WorkBrief, type BriefSuggestion } from '@velaros-ai/velaros'
import type { SessionRecentTask } from '@velaros-ai/capabilities/sessions/contracts'
import { createMemoryConsolidation } from '@velaros-ai/velaros'
import type { WebSpacePort } from '@velaros-ai/capabilities/web'
import type { RuntimeSessionBinding, VelarosSession } from '@velaros-ai/velaros'
import type { GoalControl, GoalState, TaskPlan } from '@velaros-ai/velaros/contracts'
import type { RuntimeNoteRead } from '@velaros-ai/velaros/contracts'
import {
  assertPresent,
  isNotUndefined,
  isPresent,
  isUndefined,
  Log,
  toNullable,
  toOptional,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { velarosSharedResources } from '@velaros-ai/velaros/core/platform/shared-resources'
import { createMemoryStore } from '@velaros-ai/velaros/memory'
import { resolveNodeRuntimeBinding } from '@velaros-ai/velaros/node'
import type { ActPresentation } from '@velaros-ai/velaros/renderer'
import { createActEventProjector } from '@velaros-ai/velaros/renderer'

import runtimeSnapshot from '../../../../resources/runtime-snapshot.json'
import { ConversationRequestNotice } from '../../../shared/conversation/ConversationRequest'
import { ConversationRunChangesNotice } from '../../../shared/conversation/ConversationRunChanges'
import { userFacingError } from '../../../shared/UserFacingError'
import {
  contextUsageForRequest,
  conversationDone,
  stalledMessage,
  terminalStatusMessage,
  toConversationInput,
  usageTelemetryFromProvider,
} from '../../domain/rules/ConversationRules'
import type { ConversationHandoff } from '../../domain/types/ConversationHandoffTypes'
import type {
  ConversationMediaOutcome,
  SessionExecutionPort,
} from '../../domain/types/ConversationTypes'
import type {
  ActiveConversationRun,
  ConversationBrowser,
  ConversationControlHandle,
  ConversationControlOptions,
  ConversationInput,
  ConversationRunConfiguration,
  ConversationRunOutcome,
  ConversationSessionEvent,
  ConversationWorkspaceHandle,
  ConversationWorkspaceOptions,
} from '../../domain/types/ConversationTypes'
import type { AgentFeedbackApi } from '../../domain/types/FeedbackTypes'
import type { MemoryResolver } from '../../domain/types/MemoryTypes'
import { sha256Hex } from '../../utils/storage'
import { activeMemoryScope } from '../services/MemoryBinding'
import type { PeopleServiceApi } from '../services/PeopleService'
import {
  type ConversationContextRead,
  ConversationSessionStore,
} from '../state/ConversationSessionStore'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'

import { type BuiltinFeatureAccess, whileFeatureEnabled } from './BuiltinFeatureAccess'
import type { ComputerControl } from './ComputerControl'
import { ConversationAnalytics } from './ConversationAnalytics'
import { DebugModelRequests } from './DebugModelRequests'
import { readAuxiliaryEvaluation, readDebugTrace } from './ConversationDebugTrace'
import { pendingSnapshot } from './ConversationPendingSnapshot'
import { ConversationMediaBatch } from './ConversationMediaBatch'
import type {
  ConversationRunChangesApi,
  ConversationRunChangesTrack,
} from './ConversationRunChanges'
import { ConversationUsageAccounting } from './ConversationUsageAccounting'
import type { SessionAccessApi } from './SessionAccess'
import { ScheduledTaskFeatureId } from '../../domain/rules/ScheduledTaskCapability'
import { WorkspaceSession, type WorkspaceSessionOptions } from './WorkspaceSession'

interface ConversationAuthorization {
  readonly account: string
  assertCurrent(): void
}

// 本机执行使用固定所有者；Cloud 账号只控制需要登录的远程能力。
const LocalConversationOwner = 'velaros-desktop:local'

/** 会话控制操作遇到运行中的会话怎么办：readActive 读活动运行时；controlActive 改活动运行时，stopAfter 改完停下这一轮。 */
type SessionControlOptions =
  | { readActive: true; contextId?: string; controlActive?: undefined; stopAfter?: undefined }
  | { controlActive: true; stopAfter: boolean; readActive?: undefined }

/** 回合追踪投到的几块账：脚本卡、子 Agent 线程与脚本卡上的运行中输出。 */
interface ConversationTraceBoards {
  readonly scripts: ConversationScriptBoard
  readonly agents: ConversationAgentBoard
  readonly commandOutput: ConversationCommandOutputBoard
}

/** Desktop 展示流交付端口。 */
interface ConversationStreamSink {
  /** 静默执行没有可交付交互卡的界面，遇到交互必须停止。 */
  unattended?: boolean
  /** 等待已产生事件持久化与发送。 */
  flush(): Promise<void>
  /** 投递产品消息事件。 */
  handleEvent(event: ChatStreamNoticeEvent): void
  /** 投递产品运行状态。 */
  handleExecutionState(payload: StreamStatePayload): void
}

/** Desktop 为当前 Platform 主聊天提供的依赖。 */
interface ConversationRuntimeOptions extends WorkspaceSessionOptions {
  featureAccess?: Pick<BuiltinFeatureAccess, 'signal'>
  scripts?: ConversationWorkspaceOptions['scripts']
  computer?: ComputerControl
  handoff(
    sessionId: string,
    directory: string,
    beforeMessageId: Nullable<string>,
    signal: AbortSignal
  ): Promise<Nullable<ConversationHandoff>>
  initialForkHandoff?(
    sessionId: string,
    signal: AbortSignal
  ): Promise<Nullable<ConversationHandoff>>
  people: Pick<PeopleServiceApi, 'get' | 'list'>
  access: Pick<SessionAccessApi, 'createExecutionLease'>
  analytics?: ProductAnalyticsMetricsApi

  feedback?: AgentFeedbackApi
  /** 产品会话数据根目录。 */
  dataDir: string
  /** 按当前请求解析模型、服务商与权限。 */
  configure(request: ChatSendRequest, signal: AbortSignal): Promise<ConversationRunConfiguration>
  /** 创建带交付失败回调的产品事件流。 */
  stream(sessionId: string, onFailure: (error: unknown) => void): ConversationStreamSink
  /** 本会话绑定的项目根；空数组表示不采集，不回退到请求中的工作区。 */
  projectRoots?(sessionId: string): readonly string[]
  /** 会话的受管基础目录；持久执行根固定后不再读取。 */
  shellRoot?(sessionId: string): string | undefined
  /** 宿主环境条目（如操作系统）；Platform 每帧把它和当地时间一起交给模型。 */
  environment?(): Readonly<Record<string, string>>
  /** 固定记忆设置，并为主执行和已指定成员的子任务绑定范围。 */
  memoryForRun?(): MemoryResolver | undefined
  skillCaptureEnabled: () => boolean
  /** 只对已登记团队会话提供组织规则及端口。 */
  /** 主任务使用的会话内置浏览器。 */
  browser?(request: ChatSendRequest): ConversationBrowser | undefined
  /** 主、子任务可显式使用的独立外部页面。 */
  externalBrowser?(sessionId: string): ConversationBrowser | undefined
  /** 网上查资料（velaros:web）的无头页面，所有会话共用；不给就不挂。 */
  web?: WebSpacePort
  /** 这个会话这一轮的会话间通信端口（velaros:sessions）；不给就不挂。 */
  sessions?(request: ChatSendRequest): SessionsSpacePort | undefined
  /** 注入空闲状态控制会话的资源所有者。 */
  control?(options: ConversationControlOptions): Promise<ConversationControlHandle>
  /** 注入执行会话的资源所有者。 */
  open?(options: ConversationWorkspaceOptions): Promise<ConversationWorkspaceHandle>
  /** 按绑定项目汇总本轮提交回执；不给就没有改动卡。 */
  runChanges?: ConversationRunChangesApi
}

/** Desktop 主聊天的 Platform 控制面。 */
export interface ConversationRuntimeApi {
  readonly reviews: Pick<ConversationReviews, 'read' | 'answer' | 'subscribe'>
  /** 取得指定产品会话的执行端口。 */
  resolve(sessionId: string): SessionExecutionPort
  /** 只读查询持久人员绑定，不创建会话目录或打开执行句柄。 */
  getPersonOfSession(sessionId: string): Promise<Nullable<Person>>
  /** 读取当前目标。 */
  getGoal(sessionId: string): Promise<Nullable<GoalState>>
  getPlan(sessionId: string): Promise<Nullable<TaskPlan>>
  /** 以当前版本执行用户目标操作。 */
  controlGoal(sessionId: string, input: GoalControl): Promise<GoalState>
  /** 订阅笔记状态变化并返回退订函数。 */
  subscribeNotesChanged(listener: (sessionId: string) => void): () => void
  /** 订阅一轮运行结束（成功、失败、中断都算）并返回退订函数。 */
  subscribeRunSettled(listener: (sessionId: string) => void): () => void
  /** 订阅每轮运行的结局（做完、失败、停下、等人回答），带着这一轮说的话；返回退订函数。 */
  subscribeRunOutcome(listener: (outcome: ConversationRunOutcome) => void): () => void
  /** 会话眼下有没有在跑。 */
  taskBrief(sessionId: string): Promise<Nullable<WorkBrief>>
  nextSuggestions(
    sessionId: string,
    inputId: string,
    language: 'zh' | 'en'
  ): Promise<BriefSuggestion[]>
  recentTasks(sessionId: string): Promise<SessionRecentTask[]>
  isRunning(sessionId: string): boolean
  /** 分页读取工作笔记目录。 */
  listNotes(
    sessionId: string,
    input?: { after?: string; limit?: number }
  ): ReturnType<VelarosSession['listNotes']>
  /** 读取指定笔记正文。 */
  readNote(sessionId: string, input: RuntimeNoteRead): ReturnType<VelarosSession['readNote']>
  /** 调试面板按私有执行上下文读取根会话或支线的模型回合。 */
  debugTrace(
    sessionId: string,
    input?: Omit<ChatDebugTraceRequest, 'sessionId'>
  ): Promise<ChatDebugTracePage>
  /** 停止会话并删除其 Platform 数据。 */
  deleteSession(sessionId: string): Promise<void>
  /** 中断当前运行并等待释放，随后仍可接收新任务。 */
  cancelAll(): Promise<void>
  /** 停止全部运行并等待资源释放。 */
  close(): Promise<void>
}

/** 将 Desktop 会话控制面接到 Platform；持久上下文和实际执行全部归 Runtime。 */
export class ConversationRuntime implements ConversationRuntimeApi {
  public readonly reviews: ConversationReviews
  private readonly debugRequests = new DebugModelRequests()
  private readonly consolidation = createMemoryConsolidation()
  private readonly workspace: WorkspaceSession
  private readonly lifecycle = new ConversationLifecycle<ActiveConversationRun>()
  private readonly accounting = new WeakMap<ActiveConversationRun, ConversationUsageAccounting>()
  /** 外部读取与控制借用活动句柄；收尾先封闭借用入口，再等这些操作结算。 */
  private readonly handleOperations = new WeakMap<ActiveConversationRun, Set<Promise<void>>>()
  private readonly notebookListeners = new Set<(sessionId: string) => void>()
  private readonly settledListeners = new Set<(sessionId: string) => void>()
  private readonly outcomeListeners = new Set<(outcome: ConversationRunOutcome) => void>()
  private closing?: Promise<void>
  private cancelling?: Promise<void>
  private readonly pendingChanges = new WeakMap<
    ActiveConversationRun,
    ConversationRunChangesTrack
  >()
  private readonly postprocessing = new Map<
    string,
    Set<{ controller: AbortController; completed: Promise<void> }>
  >()
  private readonly storage: ConversationSessionStore
  private readonly media = new ConversationMediaBatch()

  public constructor(private readonly options: ConversationRuntimeOptions) {
    this.workspace = new WorkspaceSession(options)
    this.storage = new ConversationSessionStore(options.dataDir)
    this.reviews = new ConversationReviews(async (sessionId) => {
      if (this.closing || this.cancelling || this.lifecycle.deleting(sessionId)) return
      const authorization = this.authorize()
      const assertCurrent = () => {
        authorization.assertCurrent()
        if (this.closing || this.cancelling || this.lifecycle.deleting(sessionId))
          throw new AppError('CANCELLED', 'Conversation closed')
      }
      const state = await this.storage.read(sessionId, authorization.account, assertCurrent)
      if (!state) return
      return {
        directory: this.storage.path(sessionId),
        contexts: new Set(state.contexts.map((entry) => entry.id)),
        assertCurrent,
        skillRoot: this.options.features?.skillRoot,
        allowSkill: options.skillCaptureEnabled,
        memory: async (scope, contextId) => {
          const memoryActivation = options.featureAccess?.signal('memory')
          const bind = !memoryActivation?.aborted && options.memoryForRun?.()
          if (!bind) return
          const context = state.contexts.find((entry) => entry.id === contextId)
          if (!context || (scope === 'person') !== !!context.personId) return
          if (scope === 'project') {
            const roots = options.projectRoots?.(sessionId)
            if (roots?.length !== 1) return
            const path = await this.storage.resolveWorkspace(roots[0])
            if (path) return this.projectMemory(path, memoryActivation)
            return
          }
          if (
            context.personId &&
            (options.featureAccess?.signal('people')?.aborted ||
              !(await options.people.get(context.personId)))
          )
            return
          return (await bind(context.personId))?.automatic
        },
        settleSkill: async (card, result) => {
          const analytics = options.analytics
          analytics?.recordRuntime(
            ConversationAnalytics.background({
              counter: result === 'saved' ? 'task.captureSaved' : 'task.captureDeclined',
            })
          )
          await this.taskHistory.settleSkill(
            this.storage.contextPath(sessionId, card.contextId),
            sessionId,
            card.taskId,
            card.requestId,
            result
          )
        },
      }
    })
  }

  private projectMemory(path: string, activation?: AbortSignal) {
    return activeMemoryScope(
      createMemoryStore({
        root: join(velarosSharedResources.dataRoot(), 'memory', 'projects'),
      }).scope('project:' + path),
      activation,
      this.options.analytics,
      'project'
    )
  }

  public resolve(sessionId: string): SessionExecutionPort {
    return {
      submit: (request, authorization, signal) => this.submit(request, authorization, signal),
      status: () => this.status(sessionId),
      pending: (kind) => this.pending(sessionId, kind),
      // 输入框里回答一句话的提问；卡片上照样写上这句回答
      input: (answer) =>
        this.withRequiredSession(sessionId, async (session) => {
          const request = (await session.inspect()).pending.find(
            (item) => interactionKind(item) === 'input'
          )
          if (!request)
            throw userFacingError('VALIDATION', '当前会话没有等待回答的问题。', {
              key: 'errors.conversation.noPendingQuestion',
            })
          await session.answer({ id: request.id, runId: request.runId, value: answer })
          this.interactionBoard(sessionId)?.answer(request.id, { text: answer })
        }),
      // 交互卡上的回答：按请求身份找到还在等的那一个，转成它认的值交回；交成功了再把回答写上卡
      answer: (requestId, answer) =>
        this.withRequiredSession(sessionId, async (session) => {
          const request = (await session.inspect()).pending.find((item) => item.id === requestId)
          if (!request)
            throw userFacingError('VALIDATION', '这个请求已经过期。', {
              key: 'errors.conversation.confirmationExpired',
            })
          await session.answer({
            id: request.id,
            runId: request.runId,
            value: platformAnswer(request, answer),
          })
          this.interactionBoard(sessionId)?.answer(request.id, answer)
        }),
      guidance: (message, authorization, signal) =>
        this.withRequiredSession(sessionId, async (session) => {
          authorization?.assertCurrent()
          signal?.throwIfAborted()
          // 同伴信息只入队，不能替用户回答或撤销正在等待的确认。
          const pending = authorization?.peerSessionId ? [] : (await session.inspect()).pending
          authorization?.assertCurrent()
          signal?.throwIfAborted()
          await session.steer(toConversationInput(message, authorization?.peerSessionId))
          // 先接纳引导再解除等待，避免恢复后的模型在看到新指示之前继续旧方向。
          for (const request of pending) {
            if (!(await session.inspect()).pending.some((item) => item.id === request.id)) continue
            authorization?.assertCurrent()
            const answer = { declined: true }
            await session.answer({
              id: request.id,
              runId: request.runId,
              value: platformAnswer(request, answer),
            })
            this.interactionBoard(sessionId)?.answer(request.id, answer)
          }
        }),
      cancel: async () => {
        const authorization = this.authorize()
        await this.storage.read(sessionId, authorization.account, authorization.assertCurrent)
        authorization.assertCurrent()
        const result = await this.cancel(sessionId)
        authorization.assertCurrent()
        return result
      },
    }
  }

  public async getPersonOfSession(sessionId: string): Promise<Nullable<Person>> {
    const authorization = this.authorize()
    const person = await whileFeatureEnabled(
      this.options.featureAccess?.signal('people'),
      null,
      () => this.readPersonOfSession(sessionId, authorization)
    )
    authorization.assertCurrent()
    return person
  }

  private async readPersonOfSession(
    sessionId: string,
    authorization: ConversationAuthorization,
    assertCurrent = authorization.assertCurrent
  ): Promise<Nullable<Person>> {
    const state = await this.storage.read(sessionId, authorization.account, assertCurrent)
    assertCurrent()
    const context = state?.contexts.find((entry) => entry.id === state.currentContextId)
    if (!context?.personId) return null
    // 历史上下文保留当时的人员归属。成员已删除时，下一次隐式发送使用普通会话。
    const person = await this.options.people.get(context.personId).catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'NOT_FOUND') return null
      throw error
    })
    assertCurrent()
    return person
  }

  private authorize(previous?: { assertCurrent(): void }): ConversationAuthorization {
    const lease = this.options.access.createExecutionLease()
    const assertCurrent = (): void => {
      lease.assertCurrent()
      previous?.assertCurrent()
    }
    assertCurrent()
    return { account: LocalConversationOwner, assertCurrent }
  }

  public async getGoal(sessionId: string): Promise<Nullable<GoalState>> {
    return this.withSessionControl(
      sessionId,
      (session) => session.getGoal(),
      { readActive: true },
      null
    )
  }

  public getPlan(sessionId: string): Promise<Nullable<TaskPlan>> {
    return this.withSessionControl(
      sessionId,
      (session) => session.getPlan(),
      { readActive: true },
      null
    )
  }

  public async controlGoal(sessionId: string, input: GoalControl): Promise<GoalState> {
    return this.withSessionControl(
      sessionId,
      async (session) => {
        const goal = await session.getGoal()
        if (!goal)
          throw userFacingError('NOT_FOUND', '当前会话没有目标。', {
            key: 'errors.conversation.noGoal',
          })
        if (input.baseRevision !== goal.revision)
          throw userFacingError('VALIDATION', '目标已变化，请刷新后重试。', {
            key: 'errors.conversation.goalChanged',
          })
        return session.controlGoal({ ...input, baseRevision: goal.revision })
      },
      { controlActive: true, stopAfter: input.action !== 'resume' }
    )
  }

  public subscribeNotesChanged(listener: (sessionId: string) => void): () => void {
    this.notebookListeners.add(listener)
    return () => this.notebookListeners.delete(listener)
  }

  public subscribeRunSettled(listener: (sessionId: string) => void): () => void {
    this.settledListeners.add(listener)
    return () => this.settledListeners.delete(listener)
  }

  public subscribeRunOutcome(listener: (outcome: ConversationRunOutcome) => void): () => void {
    this.outcomeListeners.add(listener)
    return () => this.outcomeListeners.delete(listener)
  }

  private readonly taskHistory = createSessionTaskHistory()

  public taskBrief(sessionId: string): Promise<Nullable<WorkBrief>> {
    return this.taskHistory.detail(this.storage.path(sessionId))
  }

  public nextSuggestions(
    sessionId: string,
    inputId: string,
    language: 'zh' | 'en'
  ): Promise<BriefSuggestion[]> {
    return this.taskHistory.suggestions(this.storage.path(sessionId), inputId, language)
  }

  public recentTasks(sessionId: string): Promise<SessionRecentTask[]> {
    return this.taskHistory.recent(this.storage.path(sessionId))
  }

  public isRunning(sessionId: string): boolean {
    return this.lifecycle.running(sessionId)
  }

  public listNotes(sessionId: string, input: { after?: string; limit?: number } = {}) {
    return this.withSessionControl(
      sessionId,
      (session) => session.listNotes(input),
      { readActive: true },
      { items: [], nextAfter: null }
    )
  }

  public readNote(sessionId: string, input: RuntimeNoteRead) {
    return this.withSessionControl(sessionId, (session) => session.readNote(input), {
      readActive: true,
    })
  }

  /** 调试面板读这个会话（或它的一条支线）的模型回合：运行中读活动运行时，空闲时临时打开控制会话。 */
  public debugTrace(sessionId: string, input: Omit<ChatDebugTraceRequest, 'sessionId'> = {}) {
    return this.withSessionHandle(
      sessionId,
      async (handle, selected) => ({
        // 任务账本需遍历主会话及所有支线，列表刷新和单回合详情都不读取它。
        ...(input.auxiliaryOnly
          ? {
              sessionId,
              branches: [],
              turns: [],
              omitted: 0,
              fullContent: false,
              auxiliary: await readAuxiliaryEvaluation(handle.session),
            }
          : await readDebugTrace((query) => handle.trace(query), sessionId, {
              branch: input.branch,
              detailSequence: input.detailSequence,
              recentBefore: input.recentBefore,
              methodsOnly: input.methodsOnly,
              requestSequences: handle.requestSequences,
              requestBody: (id) => this.debugRequests.read(sessionId, selected.context!.id, id),
              after:
                input.cursor && input.cursor.contextId === selected.context?.id
                  ? input.cursor.sequence
                  : undefined,
            })),
        contextId: selected.context!.id,
        contexts: selected.contexts,
      }),
      { readActive: true, contextId: input.contextId },
      (selected): ChatDebugTracePage => ({
        contextId: selected.context?.id ?? null,
        contexts: selected.contexts,
        sessionId: input.branch ?? sessionId,
        branches: [],
        turns: [],
        omitted: 0,
      })
    )
  }

  private notifyNotesChanged(sessionId: string): void {
    this.notify(this.notebookListeners, sessionId, '笔记刷新通知失败')
  }

  /** 逐个通知监听者；一个监听者出错不影响其余的，也不影响运行本身。 */
  private notify(
    listeners: ReadonlySet<(sessionId: string) => void>,
    sessionId: string,
    failure: string
  ): void {
    for (const listener of listeners) {
      try {
        listener(sessionId)
      } catch (error) {
        Log.tag('ConversationSession').warn(failure, error)
      }
    }
  }

  private withSessionControl<T>(
    sessionId: string,
    operation: (session: ConversationControlHandle['session']) => Promise<T>,
    options: SessionControlOptions,
    missing?: T
  ): Promise<T> {
    return this.withSessionHandle(
      sessionId,
      (handle) => operation(handle.session),
      options,
      isNotUndefined(missing) ? () => missing : undefined
    )
  }

  /**
   * 在会话上做一件控制或读取：运行中按选项用活动运行时（readActive 只读、controlActive 可改），
   * 空闲时临时打开一个不带模型的控制会话，做完就关。同一会话的这类操作排成一队。
   */
  private async withSessionHandle<T>(
    sessionId: string,
    operation: (handle: ConversationControlHandle, selected: ConversationContextRead) => Promise<T>,
    options: SessionControlOptions,
    missing?: (selected: ConversationContextRead) => T
  ): Promise<T> {
    if (!sessionId.trim() || this.closing || this.lifecycle.deleting(sessionId))
      throw userFacingError('UNAVAILABLE', '会话正在关闭或身份无效。', {
        key: 'errors.conversation.closingOrInvalid',
      })
    const authorization = this.authorize()
    const pending = this.lifecycle.control(sessionId, async () => {
      authorization.assertCurrent()
      if (this.closing || this.lifecycle.deleting(sessionId))
        throw userFacingError('UNAVAILABLE', '会话正在关闭。', {
          key: 'errors.conversation.closing',
        })
      const selected = await this.storage.readContext(
        sessionId,
        authorization.account,
        options.readActive ? options.contextId : undefined,
        authorization.assertCurrent
      )
      const { context } = selected
      authorization.assertCurrent()
      const running = this.lifecycle.current(sessionId)
      const preparingCurrent =
        !running?.contextId &&
        !running?.handle &&
        (!context || selected.contexts.some((entry) => entry.id === context.id && entry.isCurrent))
      const active = running?.contextId === context?.id || preparingCurrent ? running : undefined
      if (active) {
        // 摘要可显式约定准备期的空值；正文读取和控制操作必须取得真实句柄。
        if ((!context || !active.handle) && !options.controlActive && missing)
          return missing(selected)
        if (!context || !active.handle)
          throw userFacingError('UNAVAILABLE', '会话正在准备，请稍后再试。', {
            key: 'errors.conversation.sessionPreparing',
          })
        const result = await this.withActiveHandle(active, (handle) => operation(handle, selected))
        authorization.assertCurrent()
        if (options.stopAfter) await this.cancel(sessionId)
        authorization.assertCurrent()
        return result
      }
      const exists = context && (await this.storage.contextExists(sessionId, context.id))
      authorization.assertCurrent()
      if (!context || !exists) {
        if (missing) return missing(selected)
        throw userFacingError('NOT_FOUND', 'The conversation has no execution context.', {
          key: 'errors.conversation.noNotes',
        })
      }
      const shellRoot = await this.canonicalExecutionRoot(
        selected.executionRoot!,
        authorization.assertCurrent
      )
      const binding = context.binding
      const handle = await (
        this.options.control ?? ((options) => this.workspace.openControl(options))
      )({
        sessionId,
        dataDir: this.storage.contextPath(sessionId, context.id),
        shellRoot,
        binding,
        assertCurrent: authorization.assertCurrent,
      })
      try {
        authorization.assertCurrent()
        const result = await operation(handle, selected)
        authorization.assertCurrent()
        return result
      } finally {
        await handle.close()
        authorization.assertCurrent()
      }
    })
    const result = await pending
    authorization.assertCurrent()
    return result
  }

  public async deleteSession(sessionId: string): Promise<void> {
    const authorization = this.authorize()
    await this.storage.read(sessionId, authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    return this.lifecycle.remove(sessionId, async () => {
      await this.cancel(sessionId)
      authorization.assertCurrent()
      await this.stopPostprocessing(sessionId)
      authorization.assertCurrent()
      // 后台进程与管道未确认收尾时保留会话目录，允许所有者复核并重试删除。
      await this.options.shells.terminateSessionBackgroundTasks(sessionId, true)
      authorization.assertCurrent()
      await this.lifecycle.drain(sessionId)
      authorization.assertCurrent()
      await this.taskHistory.invalidate(this.storage.path(sessionId))
      await this.reviews.drain(sessionId)
      await this.storage.delete(sessionId)
      this.debugRequests.clear(sessionId)
      this.options.computer?.forgetSession(sessionId)
      authorization.assertCurrent()
    })
  }

  public cancelAll(): Promise<void> {
    if (this.cancelling) return this.cancelling
    // abort 监听器可同步重入。先封闭准入，再立即取消全部活动运行。
    const cancellation = Promise.withResolvers<void>()
    this.cancelling = cancellation.promise.finally(() => {
      this.cancelling = undefined
    })
    cancellation.resolve(
      Promise.allSettled([this.lifecycle.cancelAll(), this.taskHistory.invalidate()]).then(() =>
        this.reviews.drain()
      )
    )
    return this.cancelling
  }

  public close(): Promise<void> {
    this.closing ??= Promise.resolve().then(async () => {
      await this.taskHistory.close()
      await this.consolidation.close()
      await Promise.allSettled([this.cancelAll(), this.lifecycle.drain()])
      await Promise.all([...this.postprocessing.keys()].map((id) => this.stopPostprocessing(id)))
      this.debugRequests.clear()
      this.notebookListeners.clear()
      this.settledListeners.clear()
      this.outcomeListeners.clear()
    })
    return this.closing
  }

  /** 这个会话当前运行的交互卡账；没有运行时没有。 */
  private interactionBoard(sessionId: string): ConversationInteractionBoard | undefined {
    const run = this.lifecycle.current(sessionId)
    return run && this.lifecycle.board(run)
  }

  private async withRequiredSession<T>(
    sessionId: string,
    operation: (session: ConversationWorkspaceHandle['session']) => Promise<T>
  ): Promise<T> {
    const authorization = this.authorize()
    await this.storage.read(sessionId, authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    const run = this.lifecycle.current(sessionId)
    if (!run?.handle)
      throw userFacingError('VALIDATION', '当前会话没有活动运行。', {
        key: 'errors.conversation.noActiveRun',
      })
    const result = await this.withActiveHandle(run, (handle) => operation(handle.session))
    authorization.assertCurrent()
    return result
  }

  /** 准入和借用登记同步完成，避免异步读取跨过句柄关闭；失败由原调用者接收。 */
  private async withActiveHandle<T>(
    run: ActiveConversationRun,
    operation: (handle: ConversationWorkspaceHandle) => Promise<T>
  ): Promise<T> {
    const handle = run.handle
    assertPresent(handle, 'Active session handle must be available before borrowing')
    let operations = this.handleOperations.get(run)
    if (!operations) {
      operations = new Set()
      this.handleOperations.set(run, operations)
    }
    const receipt = Promise.withResolvers<void>()
    operations.add(receipt.promise)
    try {
      return await operation(handle)
    } finally {
      operations.delete(receipt.promise)
      receipt.resolve()
    }
  }

  private readonly skillActions = new WeakMap<
    ActiveConversationRun,
    Map<string, { operation: string; status: string }>
  >()
  private readonly analytics = new WeakMap<ActiveConversationRun, ConversationAnalytics>()

  private submit(
    submittedRequest: ChatSendRequest,
    authorization?: { assertCurrent(): void; readonly peerSessionId?: string },
    signal?: AbortSignal
  ): ReturnType<SessionExecutionPort['submit']> {
    const request = { ...submittedRequest }
    const fixedAuthorization = this.authorize(authorization)
    if (this.closing || this.cancelling || this.lifecycle.deleting(request.sessionId))
      throw userFacingError('VALIDATION', '会话正在关闭。', { key: 'errors.conversation.closing' })
    if (this.lifecycle.running(request.sessionId))
      throw userFacingError('VALIDATION', '当前会话正在运行，请追加引导或先停止。', {
        key: 'errors.conversation.alreadyRunning',
      })
    if (request.message.role !== 'user')
      throw userFacingError('VALIDATION', '没有可发送的用户消息。', {
        key: 'errors.conversation.noUserMessage',
      })
    const input = toConversationInput(request.message, authorization?.peerSessionId)
    let accept!: () => void
    let reject!: (error: unknown) => void
    const accepted = new Promise<void>((yes, no) => {
      accept = yes
      reject = no
    })
    const run: ActiveConversationRun = {
      controller: new AbortController(),
      completed: Promise.resolve(),
    }
    // 来源只拥有准入前的取消；input 已被 Platform 接纳后，这一轮由目标会话持有。
    const abortAdmission = (): void => run.controller.abort(signal!.reason)
    const releaseAdmission = (): void => signal?.removeEventListener('abort', abortAdmission)
    signal?.addEventListener('abort', abortAdmission, { once: true })
    if (signal?.aborted) abortAdmission()
    const analyticsGeneration = this.options.analytics?.generation()
    if (isPresent(analyticsGeneration)) this.analytics.set(run, new ConversationAnalytics())
    const analyticsStartedAt = performance.now()
    this.lifecycle.begin(request.sessionId, run)
    run.completed = Promise.resolve()
      .then(() =>
        this.consume(
          request,
          input,
          run,
          () => {
            releaseAdmission()
            accept()
          },
          fixedAuthorization
        )
      )
      .catch((error) => {
        run.outcome ??= runOutcome(request, run, 'failed', AppError.getMessage(error))
        reject(error)
        throw error
      })
      .finally(async () => {
        releaseAdmission()
        const pendingChanges = this.pendingChanges.get(run)
        this.pendingChanges.delete(run)
        if (pendingChanges?.dispose)
          await pendingChanges.dispose().catch((error: unknown) => {
            Log.tag('ConversationRuntime').warn('未交付改动采集资源释放失败', { error })
          })
        const outcome = run.outcome ?? runOutcome(request, run, 'failed', null)
        await run.brief?.finish(outcome.status, outcome.answer)
        this.lifecycle.finish(request.sessionId, run)
        this.notifyNotesChanged(request.sessionId)
        this.notify(this.settledListeners, request.sessionId, '运行结束通知失败')
        const analytics = this.analytics.get(run)
        if (analytics && this.options.analytics?.generation() === analyticsGeneration)
          this.options.analytics?.recordRuntime(
            analytics.finish(outcome.status, performance.now() - analyticsStartedAt, !!run.person)
          )
        this.analytics.delete(run)
        for (const listener of this.outcomeListeners) {
          try {
            listener(outcome)
          } catch (error) {
            Log.tag('ConversationSession').warn('运行结局通知失败', error)
          }
        }
      })
    // 同时观察两张回执，避免 IPC 尚在等待 accepted 时 completed 的拒绝无人接收。
    // 返回原始 promise，调用者仍能分别收到准入和执行失败。
    void Promise.allSettled([accepted, run.completed])
    return { accepted, completed: run.completed }
  }

  /** 专用媒体端点直接消费本次提示词，沿用会话的准入、取消和流交付。 */
  private async consumeMedia({
    request,
    input,
    run,
    sink,
    selected,
    accept,
    assertCurrent,
    startedAt,
  }: {
    request: ChatSendRequest
    input: ConversationInput
    run: ActiveConversationRun
    sink: ConversationStreamSink
    selected: Extract<ConversationRunConfiguration, { mediaGenerator: unknown }>
    accept(): void
    assertCurrent(): void
    startedAt: number
  }): Promise<void> {
    const text = input.text?.trim()
    if (!text || request.message.imageAttachments?.length)
      throw userFacingError('VALIDATION', '媒体生成需要一条文字提示。', {
        key: 'errors.conversation.mediaTextRequired',
      })
    const { mediaGenerator, provider, modelId } = selected
    run.provider = provider
    run.modelId = modelId
    const runId = randomUUID()
    const signal = run.controller.signal
    const [result] = await this.media.generate({
      generator: mediaGenerator,
      prompts: [text],
      signal,
      assertCurrent,
      publish: (block) =>
        sink.handleEvent({ type: 'notice', kind: 'conversation-media', payload: { runId, block } }),
      save: (id, media) => this.storage.saveMedia(request.sessionId, id, media),
      prepared: async () => {
        await sink.flush()
        // 媒体生成没有工作树和工作模型，目录只记录运行状态。
        run.brief = this.taskHistory.begin({
          directory: this.storage.path(request.sessionId),
          ledgerDirectory: this.storage.path(request.sessionId),
          sessionId: request.sessionId,
          taskId: runId,
          inputId: request.message.messageId ?? runId,
          text: '',
          language: request.locale === 'zh-CN' ? 'zh' : 'en',
          suggestions: false,
          authorized: () => false,
        })
        accept()
      },
    })
    const stopped = signal.aborted
    if (stopped || result?.status !== 'ready') {
      const message = stopped ? '运行已停止。' : '媒体生成失败。'
      const failure = userFacingError('UNAVAILABLE', message, {
        key: 'errors.conversation.mediaGenerationFailed',
      }).toJSON()
      sink.handleExecutionState(
        stopped
          ? { kind: 'aborted', message, executionId: request.sessionId }
          : { kind: 'error', ...failure }
      )
      run.outcome = runOutcome(request, run, stopped ? 'cancelled' : 'failed', message)
      await sink.flush()
      return
    }
    sink.handleExecutionState(conversationDone({ goal: null, startedAt }))
    run.outcome = runOutcome(request, run, 'completed', null)
    await sink.flush()
  }

  private async resolveRunPerson(
    request: ChatSendRequest,
    authorization: ConversationAuthorization,
    assertCurrent: () => void
  ): Promise<Nullable<Person>> {
    assertCurrent()
    if (isUndefined(request.personId))
      return this.readPersonOfSession(request.sessionId, authorization, assertCurrent)
    await this.storage.read(request.sessionId, authorization.account, assertCurrent)
    assertCurrent()
    const person =
      request.personId === null ? null : await this.options.people.get(request.personId)
    assertCurrent()
    return person
  }

  private async resolveExecutionBinding(
    sessionId: string,
    person: Nullable<Person>,
    authorization: ConversationAuthorization,
    cwd: string
  ): Promise<RuntimeSessionBinding> {
    authorization.assertCurrent()
    const storageDirectory = await this.storage.storageRoot()
    authorization.assertCurrent()
    const distance = relative(cwd, storageDirectory)
    // 全本机执行并不允许把宿主事实库放进业务工作目录，避免任务写入覆盖自己的权威记录。
    if (distance !== '..' && !distance.startsWith(`..${sep}`) && !isAbsolute(distance))
      throw userFacingError(
        'VALIDATION',
        'Conversation storage must be outside the business execution directory.',
        {
          key: 'errors.conversation.executionRootRequired',
        }
      )
    const node = {
      cwd,
      executable: this.options.nodeExecutable,
      executableIdentity: this.options.nodeExecutableIdentity,
      binding: this.storage.executionBinding(sessionId, authorization.account, person?.id ?? null),
    }
    const binding = await resolveNodeRuntimeBinding(node)
    authorization.assertCurrent()
    return binding
  }

  private async canonicalExecutionRoot(root: string, assertCurrent: () => void): Promise<string> {
    const current = await this.storage.resolveWorkspace(root)
    assertCurrent()
    if (current !== root)
      throw userFacingError(
        'CONFLICT',
        'The canonical conversation execution directory has changed.',
        { key: 'errors.conversation.executionRootChanged' }
      )
    return root
  }

  private async consume(
    request: ChatSendRequest,
    input: ConversationInput,
    run: ActiveConversationRun,
    accept: () => void,
    authorization: ConversationAuthorization
  ): Promise<void> {
    const signal = run.controller.signal
    const assertCurrent = (): void => {
      authorization.assertCurrent()
      signal.throwIfAborted()
    }
    const startedAt = Date.now()
    const sink = this.options.stream(request.sessionId, (error) => run.controller.abort(error))
    const control = this.options.computer?.open(
      request.sessionId,
      signal,
      request.locale,
      async (message, approvalSignal) => {
        const handle = run.handle
        if (!handle?.requestApproval)
          throw new AppError(
            'UNAVAILABLE',
            'Conversation handle is not ready for Computer Use approval.'
          )
        return handle.requestApproval(message, approvalSignal)
      }
    )
    // 回合 → 所属运行；回合边界与收尾按它读追踪。
    const turns = new Map<string, string>()
    const delivered = new Map<string, string>()
    this.accounting.set(
      run,
      new ConversationUsageAccounting(
        (payload) => sink.handleExecutionState(payload),
        () => ({ provider: run.provider, model: run.modelId ?? '' }),
        (trace) => this.analytics.get(run)?.record(trace, undefined, true)
      )
    )
    const onActivity = (activity: ConversationActivity) =>
      sink.handleEvent({ type: 'notice', kind: ConversationActivityNotice, payload: { activity } })
    const scriptPresentation = { showScriptLanguage: true }
    const scripts = new ConversationScriptBoard(
      (payload) => sink.handleEvent({ type: 'notice', kind: ConversationScriptNotice, payload }),
      scriptPresentation
    )
    let participants: readonly Person[] = []
    const agents = new ConversationAgentBoard(
      (payload) => sink.handleEvent({ type: 'notice', kind: ConversationAgentNotice, payload }),
      () => run.modelId,
      (profile) => participants.find((person) => person.id === profile)?.name ?? null,
      scriptPresentation
    )
    const interactions = new ConversationInteractionBoard((payload) =>
      sink.handleEvent({ type: 'notice', kind: ConversationInteractionNotice, payload })
    )
    this.lifecycle.bind(run, interactions)
    const thinking = new ConversationThinkingBoard((payload) =>
      sink.handleEvent({ type: 'notice', kind: ConversationThinkingNotice, payload })
    )
    const text = new ConversationTextBoard(
      (payload) => sink.handleEvent({ type: 'notice', kind: ConversationTextNotice, payload }),
      'retain'
    )
    const commandOutput = new ConversationCommandOutputBoard(
      (payload) =>
        sink.handleEvent({ type: 'notice', kind: ConversationCommandOutputNotice, payload }),
      (executionId) => scripts.cardOf(executionId)
    )
    const traces = new ConversationRunTraces(
      [scripts, agents],
      (turnId) =>
        this.projectTrace(sink, { scripts, agents, commandOutput }, run, turnId, delivered),
      (turnId, final) => this.refreshTraceProjection(agents, run, turnId, final)
    )
    let admitted = false
    let submittedRef: string | undefined
    let additionalInput = false
    const generation = this.options.analytics?.generation()
    const reflection: NonNullable<Parameters<typeof this.taskHistory.begin>[0]['reflection']> = {
      independent: true,
    }
    const recordReview = (event: Parameters<ConversationAnalytics['environment']>[0]) => {
      if (isPresent(generation) && this.options.analytics?.generation() === generation)
        this.options.analytics.recordRuntime(ConversationAnalytics.background(event))
    }
    let publishMemory: (() => void) | undefined
    this.consolidation.invalidate(request.sessionId)
    let failure: unknown
    // 停止路径在句柄关闭前采过一次改动后，后台不能再采一次，否则会读空并覆盖已采集的提交。
    let capturedBeforeHandleClose = false
    let goal: Nullable<GoalState> = null
    let changes: Nullable<ConversationRunChangesTrack> = null
    try {
      assertCurrent()
      sink.handleExecutionState({ kind: 'phase', teamPhase: 'preparing' })
      // 读目标、翻笔记会临时打开同一份会话（界面选中会话就会读目标）：等它们收尾再起跑，发送不因此
      // 被拒。运行已登记为活动，之后进来的控制操作不会再打开会话。
      await this.lifecycle.drain(request.sessionId)
      assertCurrent()
      const peopleActivation = this.options.featureAccess?.signal('people')
      const selectedPerson = await whileFeatureEnabled(peopleActivation, null, () =>
        this.resolveRunPerson(request, authorization, () => {
          assertCurrent()
          peopleActivation?.throwIfAborted()
        })
      )
      assertCurrent()
      run.projector = createActEventProjector()
      run.locale = request.locale
      const memoryActivation = this.options.featureAccess?.signal('memory')
      const selectedMemory = memoryActivation?.aborted ? undefined : this.options.memoryForRun?.()
      const configured = await this.options.configure(request, signal)
      assertCurrent()
      const person = peopleActivation?.aborted ? null : selectedPerson
      run.person = toOptional(person)
      if ('mediaGenerator' in configured) {
        await this.consumeMedia({
          request,
          input,
          run,
          sink,
          selected: configured,
          accept,
          assertCurrent,
          startedAt,
        })
        return
      }
      const bindMemory = memoryActivation?.aborted ? undefined : selectedMemory
      const memory =
        person && bindMemory
          ? await whileFeatureEnabled(peopleActivation, undefined, () => bindMemory(person.id))
          : await bindMemory?.(null)
      assertCurrent()
      const { provider, ...modelConfiguration } = configured
      const configuration = { ...modelConfiguration, person: toOptional(person) }
      const root = this.options.features?.skillRoot
      const allowed = () => {
        assertCurrent()
        return (
          !this.closing &&
          !this.cancelling &&
          !this.lifecycle.deleting(request.sessionId) &&
          !!configuration.allowSkillCapture?.()
        )
      }
      if (root && !sink.unattended && !input.origin && configuration.assistantModel && allowed())
        this.skillActions.set(run, new Map())
      run.provider = provider
      run.modelId = configuration.model.id
      run.modelLimits = configuration.model.limits
      const stored = await this.storage.read(
        request.sessionId,
        authorization.account,
        assertCurrent
      )
      const shellRoot = stored
        ? await this.canonicalExecutionRoot(stored.executionRoot, assertCurrent)
        : await this.storage.resolveWorkspace(this.options.shellRoot?.(request.sessionId))
      assertCurrent()
      if (!shellRoot)
        throw userFacingError('UNAVAILABLE', 'Conversation has no execution directory.', {
          key: 'errors.conversation.executionRootRequired',
        })
      const baseBinding = await this.resolveExecutionBinding(
        request.sessionId,
        person,
        authorization,
        shellRoot
      )
      const features = (await this.options.features?.executionRegistry.list()) ?? []
      assertCurrent()
      const configurationKey = sha256Hex(
        JSON.stringify({
          binding: baseBinding,
          // 纯说明变更由下一轮目录反映。执行合同、依赖或宿主授权变化仍触发交接。
          capabilityRevision: 2,
          runtime: runtimeSnapshot.packages
            .filter((item) => item.name !== '@velaros-ai/ui')
            .map((item) => item.sha256),
          features: features
            .filter(
              ({ manifest: { contribution } }) =>
                contribution.packages.length ||
                contribution.capabilities.length ||
                contribution.hostCapabilities?.length ||
                contribution.sdkCapabilities?.length
            )
            .map((item) => ({ id: item.manifest.name, generation: item.generation }))
            .sort((a, b) => a.id.localeCompare(b.id)),
        })
      )
      const currentContext = stored?.contexts.find((entry) => entry.id === stored.currentContextId)
      const reusedContext =
        currentContext &&
        currentContext.personId === (person?.id ?? null) &&
        currentContext.configurationKey === configurationKey
      const handoff = reusedContext
        ? currentContext.handoff
        : stored
          ? await this.options.handoff(
              request.sessionId,
              this.storage.resourcesPath(request.sessionId),
              request.message.messageId ?? null,
              signal
            )
          : ((await this.options.initialForkHandoff?.(request.sessionId, signal)) ?? null)
      assertCurrent()
      const selected = await this.storage.selectContext(
        request.sessionId,
        authorization.account,
        {
          personId: person?.id ?? null,
          executionRoot: shellRoot,
          configurationKey,
          binding: baseBinding,
          handoff,
        },
        assertCurrent
      )
      run.contextId = selected.context.id
      const binding = selected.context.binding
      const dataDir = this.storage.contextPath(request.sessionId, selected.context.id)
      // 项目清单同时用于执行装配与提交归属，运行中新增绑定从下一轮生效。
      let registered: string[] = []
      try {
        registered = [...new Set(this.options.projectRoots?.(request.sessionId) ?? [])]
      } catch (error) {
        Log.tag('ConversationRunChanges').caught(
          '项目绑定读取失败，本轮跳过项目上下文与改动采集',
          error
        )
      }
      const hasProjectMemory = Boolean(
        bindMemory && !memoryActivation?.aborted && registered.length === 1
      )
      let memoryProject: string | undefined
      if (this.options.runChanges || hasProjectMemory) {
        const roots = await Promise.all(
          registered.map(async (rootPath) => ({
            rootPath,
            root: await this.storage.resolveWorkspace(rootPath).catch((error: unknown) => {
              Log.tag('ConversationRuntime').warn('绑定项目不可达，本轮跳过该项目', {
                rootPath,
                error,
              })
              return undefined
            }),
          }))
        )
        assertCurrent()
        if (hasProjectMemory) memoryProject = roots[0]?.root
        changes =
          this.options.runChanges?.beginMany(
            request.sessionId,
            roots.filter((entry): entry is { root: string; rootPath: string } => !!entry.root)
          ) ?? null
      }
      if (changes) this.pendingChanges.set(run, changes)
      participants = await whileFeatureEnabled(peopleActivation, [], () =>
        this.options.people.list()
      )
      assertCurrent()
      this.analytics.get(run)?.setParticipants(
        participants.map((member) => member.id),
        selected.context.personId === (currentContext?.personId ?? null)
          ? undefined
          : selected.context.personId
            ? 'bound'
            : 'unbound'
      )
      const projectMemory =
        memoryProject && !memoryActivation?.aborted
          ? this.projectMemory(memoryProject, memoryActivation)
          : undefined
      // 此处只绑定本轮的授权范围，是否值得保存交给同一次后台复盘。
      const sharedProject = person ? undefined : projectMemory
      const target =
        configuration.allowAutomaticMemory?.() && !request.hookSubmission && !input.origin
          ? (memory?.automatic ?? sharedProject)
          : undefined
      const owner = target?.automation
      const admission = owner
        ? this.consolidation.begin(request.sessionId, owner.key, true)
        : undefined
      const openWorkspace =
        this.options.open ??
        ((options: ConversationWorkspaceOptions) =>
          this.workspace.open(options, { people: peopleActivation, memory: memoryActivation }))
      const taskAccess = this.options.featureAccess
      run.handle = await openWorkspace({
        ...configuration,
        model: request.captureDebugRequest
          ? this.debugRequests.wrap(configuration.model, request.sessionId, selected.context.id)
          : configuration.model,
        environmentTask: !input.origin && !sink.unattended ? input.text : undefined,
        taskEntry: { goal: request.executionModes?.includes('goal'), files: !!input.files?.length },
        canAnswer:
          !request.requireExactModel &&
          !input.files?.length &&
          !input.images?.length &&
          !request.executionModes?.length &&
          !request.features?.length &&
          !request.hookSubmission &&
          !selected.context.handoff &&
          !person,
        routingBrief: () => run.brief,
        onActivity,
        onEnvironment: (event) => this.analytics.get(run)?.environment(event),
        feedback: this.options.feedback,
        sessionId: request.sessionId,
        features: request.features,
        resourcesDir: this.storage.resourcesPath(request.sessionId),
        projects: registered,
        scheduledTaskScope: taskAccess && {
          activation: () => taskAccess.signal(ScheduledTaskFeatureId),
          currentProjects: () => {
            const current = new Set(this.options.projectRoots?.(request.sessionId))
            return registered.filter((root) => current.has(root))
          },
        },
        scripts: this.options.scripts,
        handoff: selected.context.handoff,
        shellRoot,
        binding,
        assertCurrent,
        environment: this.options.environment,
        memory: memoryActivation?.aborted ? undefined : memory,
        projectMemory,
        participants,
        memoryForPerson:
          peopleActivation?.aborted || memoryActivation?.aborted ? undefined : bindMemory,
        browser: this.options.browser && (() => this.options.browser?.(request)),
        externalBrowser: this.options.externalBrowser,
        web: this.options.web,
        sessions: this.options.sessions?.(request),
        // 小部件在脚本执行时交来：先把欠着的正文发掉，再按所在运行放进运行消息
        showWidget: (widget) => {
          const runId = traces.lastTurn && turns.get(traces.lastTurn)
          if (!runId) {
            Log.tag('ConversationWidget').warn('还没有模型回合，小部件没处放', { id: widget.id })
            return
          }
          text.flush()
          sink.handleEvent({
            type: 'notice',
            kind: ConversationWidgetNotice,
            payload: { ...widget, runId },
          })
        },
        showCommandOutput: (output) => commandOutput.write(output),
        generateMedia: async (generator, prompts, toolSignal) => {
          const runId = traces.lastTurn && turns.get(traces.lastTurn)
          if (!runId)
            throw new AppError('INVARIANT', 'Media generation requires an active model turn.')
          text.flush()
          const results = await this.media.generate({
            generator,
            prompts,
            signal: AbortSignal.any([signal, toolSignal]),
            assertCurrent,
            publish: (block) =>
              sink.handleEvent({
                type: 'notice',
                kind: 'conversation-media',
                payload: { runId, block },
              }),
            save: (id, media) => this.storage.saveMedia(request.sessionId, id, media),
            prepared: () => sink.flush(),
          })
          await sink.flush()
          return results
        },
        showViewedImages: async (images, toolSignal) => {
          const runId = traces.lastTurn && turns.get(traces.lastTurn)
          if (!runId) return
          for (const image of images) {
            assertCurrent()
            toolSignal.throwIfAborted()
            const id = randomUUID()
            const src = await this.storage.saveMedia(request.sessionId, id, {
              mediaType: image.mediaType,
              bytes: Buffer.from(image.data, 'base64'),
            })
            assertCurrent()
            toolSignal.throwIfAborted()
            text.flush()
            sink.handleEvent({
              type: 'notice',
              kind: 'conversation-media',
              payload: {
                runId,
                block: {
                  type: 'media-generation',
                  id,
                  kind: 'image',
                  origin: 'tool',
                  status: 'ready',
                  src,
                },
              },
            })
          }
          await sink.flush()
        },
        showImage: async (paths, toolSignal) => {
          const runId = traces.lastTurn && turns.get(traces.lastTurn)
          if (!runId)
            throw new AppError('INVARIANT', 'Publishing an image requires an active model turn.')
          assertCurrent()
          toolSignal.throwIfAborted()
          const results: ConversationMediaOutcome[] = []
          for (const path of paths) {
            const id = randomUUID()
            try {
              const src = await this.storage.savePublishedImage(request.sessionId, id, path)
              text.flush()
              sink.handleEvent({
                type: 'notice',
                kind: 'conversation-media',
                payload: {
                  runId,
                  block: { type: 'media-generation', id, kind: 'image', status: 'ready', src },
                },
              })
              results.push({ id, status: 'ready' })
            } catch (error) {
              Log.tag('ConversationMedia').debug('图片推送未完成', {
                error: AppError.getMessage(error),
              })
              results.push({ id, status: 'failed' })
            }
          }
          await sink.flush()
          return results
        },
        computer: control?.port,
        showAgentEvent: (job, event) => agents.live(job, event),
        locale: request.locale,
        executionModes: request.executionModes,
        executionDepth: request.reasoningLevel,
        dataDir,
        signal,
      })
      assertCurrent()
      // 确认历史事务身份后再开跑，避免重试把旧提交算进本轮。
      const lastCompaction = await run.handle.lastContextCompaction?.()
      if (lastCompaction !== undefined)
        sink.handleExecutionState({ kind: 'context-compacted', timestamp: lastCompaction })
      await changes?.ready(signal, (query) => run.handle!.trace(query), { dataDir, binding })
      assertCurrent()
      const session = run.handle.session
      // 运行期间定时重读：执行中的当前回合（父脚本等子任务时也看得到子任务在跑），以及还有子任务在跑的回合
      traces.start()
      // 目标模式把这条消息交给 Platform 作目标：首帧读取目标之前写入，已有进行中的目标时保持原样。
      const submitOptions: { goal?: string } = {}
      if (request.executionModes?.includes('goal') && input.text) submitOptions.goal = input.text
      assertCurrent()
      for await (const event of session.submit(input, signal, submitOptions)) {
        // 思考和 program 一样不带回合身份，总属于最近开始的那个回合；它只作展示，节流后成段发出。
        if (run.retryingModel && (event.type === 'reasoning' || event.type === 'program')) {
          run.retryingModel = false
          sink.handleExecutionState({ kind: 'phase', teamPhase: 'researching' })
        }
        if (event.type === 'reasoning') {
          if (traces.lastTurn) thinking.append(traces.lastTurn, event.runId, event.text)
          continue
        }
        thinking.flush()
        // 正文预览节流发出；别的事件发出前先把欠的发掉，保持同一回合里正文在脚本卡前面。
        if (event.type !== 'text') text.flush()
        if (event.type === 'input' && event.source !== 'submit') {
          additionalInput = true
          if (!event.origin && event.text) run.brief?.steer(event.text)
        }
        if (!admitted && event.type === 'input' && event.source === 'submit') {
          if (!event.origin) submittedRef = event.ref.id
          const checkpoint = await session.workCheckpoint().catch((error) => {
            Log.tag('WorkBrief').warn('读取任务身份失败', { error })
          })
          run.brief = this.taskHistory.begin({
            directory: this.storage.path(request.sessionId),
            ledgerDirectory: dataDir,
            routingScope: !sink.unattended && !input.origin ? selected.context.id : undefined,
            sessionId: request.sessionId,
            taskId: checkpoint?.taskId ?? event.ref.id,
            inputId: request.message.messageId ?? event.ref.id,
            text: input.text ?? '',
            origin: input.origin?.sessionId,
            language: request.locale === 'zh-CN' ? 'zh' : 'en',
            model: configuration.assistantModel,
            reflection,
            onReflection: reviewMetrics(recordReview),
            get suggestions() {
              return (
                configuration.assistantModel !== false &&
                (configuration.allowNextSuggestions?.() ?? true)
              )
            },
            authorized: () => {
              authorization.assertCurrent()
              return (
                !this.closing &&
                !this.cancelling &&
                !this.lifecycle.deleting(request.sessionId) &&
                (configuration.allowBrief?.() ?? true)
              )
            },
          })
          if (checkpoint) run.brief.checkpoint(checkpoint)
          // input 已是准入事实；取消只能改变后续执行，不能撤回这张回执。
          accept()
          admitted = true
        }
        if (event.type === 'interaction' && sink.unattended) {
          session.cancel()
          throw new AppError(
            'UNAVAILABLE',
            event.request.message || 'This run requires user input.'
          )
        }
        if (run.brief && (event.type === 'turn' || event.type === 'interaction')) {
          const checkpoint = await session
            .workCheckpoint()
            .catch((error) => Log.tag('WorkBrief').warn('读取工作树失败', { error }))
          if (checkpoint) run.brief.checkpoint(checkpoint)
        }
        if (event.type === 'turn' && !turns.has(event.turnId)) {
          turns.set(event.turnId, event.runId)
          await traces.turn(event.turnId)
          this.notifyNotesChanged(request.sessionId)
        }
        if (event.type === 'state') traces.state(event.status)
        // program 事件不带回合身份：它总属于最近开始的那个回合。
        if (event.type === 'program' && traces.lastTurn) scripts.program(traces.lastTurn, event)
        if (event.type === 'turn' || event.type === 'accepted' || event.type === 'rejected')
          run.brief?.response(event)
        if (event.type === 'accepted') scripts.accept(event.turnId)
        if (event.type === 'rejected') {
          scripts.reject(event.turnId)
          thinking.reject(event.turnId)
        }
        this.project(sink, text, run, event)
      }
      if (!admitted) {
        // Platform 给了具体原因就原样透出；没有时才用通用文案。
        const reason = run.presentation?.failure
        throw reason
          ? new AppError('VALIDATION', reason)
          : userFacingError('VALIDATION', '会话未接纳本次输入。', {
              key: 'errors.conversation.inputRejected',
            })
      }
      const actions = this.skillActions.get(run)
      if (
        root &&
        actions &&
        !additionalInput &&
        submittedRef &&
        run.presentation?.status === 'completed' &&
        !signal.aborted
      ) {
        const language = request.locale === 'zh-CN' ? 'zh' : 'en'
        const inputId = request.message.messageId ?? submittedRef
        const proposal = prepareSkillCapture({
          record: recordReview,
          root,
          allowed,
          language,
          actions: [...actions.values()],
        })
        if (proposal)
          reflection.skill = {
            evidence: proposal.evidence,
            apply: async (value, lifetime, receipt) => {
              const skill = await proposal.propose(value, lifetime)
              if (!skill || !allowed()) return 'skipped'
              return (await this.reviews.propose(
                request.sessionId,
                inputId,
                selected.context.id,
                language,
                skill.draft,
                receipt,
                lifetime
              ))
                ? 'pending'
                : 'skipped'
            },
          }
      }
      const allow = configuration.allowAutomaticMemory
      const messageId = request.message.messageId ?? submittedRef
      if (
        !signal.aborted &&
        run.presentation?.status === 'completed' &&
        !additionalInput &&
        submittedRef &&
        admission &&
        target &&
        owner &&
        allow &&
        messageId &&
        input.text
      ) {
        publishMemory = await this.consolidation.prepare({
          ledgerDirectory: dataDir,
          admission,
          submittedRef,
          session,
          memory: this.reviews.observeMemory(
            request.sessionId,
            messageId,
            selected.context.id,
            target
          ),
          projectMemory:
            sharedProject && sharedProject !== target
              ? this.reviews.observeMemory(
                  request.sessionId,
                  messageId,
                  selected.context.id,
                  sharedProject
                )
              : undefined,
          input: { id: messageId, text: input.text },
          reflection,
          promptLanguage: request.locale === 'zh-CN' ? 'zh' : 'en',
          authorized: (scope = owner.kind) => {
            authorization.assertCurrent()
            const roots = this.options.projectRoots?.(request.sessionId)
            return (
              !signal.aborted &&
              !memoryActivation?.aborted &&
              (scope !== 'person' || !peopleActivation?.aborted) &&
              !!this.options.memoryForRun?.() &&
              allow() &&
              (scope !== 'project' || (roots?.length === 1 && roots[0] === registered[0]))
            )
          },
        })
      }
      // @arch-guard:suspend code-style/require-error-logging 理由：失败记进 failure，收尾后作为终态发给界面，未接纳时再抛给调用方。
    } catch (error) {
      // 错误统一留到资源关闭后通过同一流发出终态。
      failure = AppError.from(error)
    } finally {
      await control?.close()
      thinking.flush()
      try {
        await traces.finish()
        if (run.handle) await this.projectAccounting(run, true)
        if (run.projector) {
          const previous = run.projector.snapshot()
          this.projectText(text, previous, run.projector.finish())
        }
        text.flush()
      } catch (error) {
        Log.tag('ConversationRuntime').warn('收尾时投影追踪与卡片失败', {
          error,
          sessionId: request.sessionId,
        })
        failure ??= AppError.from(error)
      } finally {
        const checkpoint = await run.handle?.session
          .workCheckpoint()
          .catch((error) => Log.tag('WorkBrief').warn('收尾读取工作树失败', { error }))
        if (checkpoint) run.brief?.checkpoint(checkpoint)
        scripts.settle()
        agents.settle()
        interactions.settle()
        commandOutput.close()
      }
      // 这次运行改过的目标，完成时带上它现在的状态；读不到不影响收尾
      try {
        goal = toNullable(await run.handle?.session.getGoal())
      } catch (error) {
        Log.tag('ConversationRuntime').warn('收尾时读不到目标', {
          error,
          sessionId: request.sessionId,
        })
      }
      try {
        const handle = run.handle
        run.handle = undefined
        await Promise.allSettled(this.handleOperations.get(run) ?? [])
        // 用户停止时执行信号已取消；句柄一关就读不到追踪，必须在关闭前按原回合采一次改动。
        if (
          changes &&
          admitted &&
          turns.size > 0 &&
          (signal.aborted || run.presentation?.status === 'cancelled')
        ) {
          try {
            await changes.capture(new AbortController().signal, { turnIds: [...turns.keys()] })
            capturedBeforeHandleClose = true
          } catch (error) {
            Log.tag('ConversationRuntime').warn('停止后采集项目改动失败', {
              error,
              sessionId: request.sessionId,
            })
          }
        }
        await handle?.close()
      } catch (error) {
        Log.tag('ConversationRuntime').warn('收尾时关闭会话失败', {
          error,
          sessionId: request.sessionId,
        })
        failure ??= AppError.from(error)
      } finally {
        run.handle = undefined
      }
    }
    // 终态与资源释放不等改动卡；后台结果携带原 runId，经同一恢复日志补入对应消息。
    if (changes) {
      const track = changes
      const runId = traces.lastTurn ? toNullable(turns.get(traces.lastTurn)) : null
      const scope = { turnIds: [...turns.keys()] }
      const stopped = signal.aborted || run.presentation?.status === 'cancelled'
      let collect = admitted && scope.turnIds.length > 0
      // 正常收尾先固定事务；用户停止时执行信号已取消，交给独立只读 worker 按原回合采集。
      if (collect && runId && !stopped) {
        try {
          await track.capture(signal, scope)
        } catch (error) {
          Log.tag('ConversationRunChanges').caught('运行结束时改动采集失败', error)
          collect = false
        }
      }
      this.pendingChanges.delete(run)
      this.enqueuePostprocessing(request.sessionId, run.completed, async (backgroundSignal) => {
        try {
          if (!collect || !runId) return
          backgroundSignal.throwIfAborted()
          // 停止时的改动已在句柄关闭前采到，这里重采会读空并覆盖它。
          if (stopped && !capturedBeforeHandleClose) {
            await track.capture(backgroundSignal, scope)
            backgroundSignal.throwIfAborted()
          }
          const projection = await track.finish(runId, true, backgroundSignal)
          if (!projection) return
          backgroundSignal.throwIfAborted()
          sink.handleEvent({
            type: 'notice',
            kind: ConversationRunChangesNotice,
            payload: projection,
          })
          await sink.flush()
        } finally {
          await track.dispose?.()
        }
      })
    }
    const status = run.presentation?.status
    if (
      failure ||
      run.presentation?.failure ||
      status === 'failed' ||
      status === 'context_blocked'
    ) {
      const reason = failure ?? run.presentation?.failure
      // 没有具体原因时不把状态名当文案给用户
      const message = reason
        ? AppError.getMessage(reason)
        : terminalStatusMessage(
            status as 'failed' | 'context_blocked',
            run.locale,
            run.presentation?.completion?.reason
          )
      sink.handleExecutionState(
        signal.aborted
          ? {
              kind: 'aborted',
              message: '运行已停止。',
              executionId: request.sessionId,
            }
          : { kind: 'error', message }
      )
      run.outcome = runOutcome(
        request,
        run,
        signal.aborted ? 'cancelled' : 'failed',
        signal.aborted ? '运行已停止。' : message
      )
      await sink.flush()
      if (!admitted) throw failure ?? new AppError('VALIDATION', message)
      return
    }
    if (signal.aborted || run.presentation?.status === 'cancelled') {
      sink.handleExecutionState({
        kind: 'aborted',
        message: '运行已停止。',
        executionId: request.sessionId,
      })
      run.outcome = runOutcome(request, run, 'cancelled', '运行已停止。')
    } else if (run.presentation?.status === 'completed') {
      sink.handleExecutionState(conversationDone({ goal, startedAt }))
      run.outcome = runOutcome(request, run, 'completed', null)
    } else {
      const notice = run.presentation?.notice
      const message =
        notice?.kind === 'stalled'
          ? stalledMessage(notice.repeatedSteps, run.locale)
          : (notice?.message ?? '任务等待新的输入。')
      sink.handleExecutionState({
        kind: 'aborted',
        message,
        executionId: request.sessionId,
      })
      run.outcome = runOutcome(request, run, 'waiting', message)
    }
    await sink.flush()
    if (run.presentation?.status === 'completed' && !signal.aborted) publishMemory?.()
    else this.consolidation.invalidate(request.sessionId)
  }

  /** 展示性补写独立于运行完成回执；删除与应用关闭仍拥有取消和排空责任。 */
  private enqueuePostprocessing(
    sessionId: string,
    settled: Promise<void>,
    operation: (signal: AbortSignal) => Promise<void>
  ): void {
    const controller = new AbortController()
    const jobs = this.postprocessing.get(sessionId) ?? new Set()
    this.postprocessing.set(sessionId, jobs)
    const job = { controller, completed: Promise.resolve() }
    jobs.add(job)
    job.completed = Promise.allSettled([settled])
      .then(() => new Promise<void>((resolve) => setImmediate(resolve)))
      .then(() => operation(controller.signal))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          Log.tag('ConversationRuntime').warn('运行后展示补写失败', { sessionId, error })
      })
      .finally(() => {
        jobs.delete(job)
        if (!jobs.size && this.postprocessing.get(sessionId) === jobs)
          this.postprocessing.delete(sessionId)
      })
  }

  private async stopPostprocessing(sessionId: string): Promise<void> {
    const jobs = [...(this.postprocessing.get(sessionId) ?? [])]
    for (const job of jobs) job.controller.abort()
    await Promise.allSettled(jobs.map((job) => job.completed))
  }

  /** 在请求封存、回合边界和关闭前读取追踪；观察失败不改变已发生的执行结果。 */
  private async projectTrace(
    sink: ConversationStreamSink,
    { scripts, agents, commandOutput }: ConversationTraceBoards,
    run: ActiveConversationRun,
    turnId: string,
    delivered: Map<string, string>
  ): Promise<void> {
    const session = run.handle?.session
    if (!session) return
    try {
      const trace = await session.trace(turnId)
      run.brief?.trace(trace)
      const actions = this.skillActions.get(run)
      if (actions && trace.sessionId === session.id) {
        recordSkillActions(actions, trace)
      }
      this.accounting.get(run)?.record(trace)
      this.analytics.get(run)?.record(trace, run.modelLimits, false, run.modelId)
      if (trace.requestSummary) {
        const id = `conversation:request:${session.id}:${turnId}`
        if (!delivered.has(id)) {
          sink.handleEvent({
            type: 'notice',
            kind: ConversationRequestNotice,
            payload: {
              id,
              turn: trace.turn + 1,
              repair: trace.repair,
              summary: trace.requestSummary,
            },
          })
          delivered.set(id, trace.requestSummary.fingerprint)
        }
      }
      scripts.trace(trace)
      agents.trace(trace, (executionId) => scripts.cardOf(executionId))
      commandOutput.settle(trace)
    } catch (error) {
      Log.tag('ConversationTrace').warn('执行记录读取失败', {
        turnId,
        error: AppError.getMessage(error),
      })
    }
  }

  /** 运行级投影每批只做一次；主回合的脚本与正文仍逐回合保序处理。 */
  private async refreshTraceProjection(
    agents: ConversationAgentBoard,
    run: ActiveConversationRun,
    turnId: string,
    final: boolean
  ): Promise<void> {
    const handle = run.handle
    if (!handle) return
    try {
      await agents.refresh((query) => handle.trace(query))
    } catch (error) {
      Log.tag('ConversationTrace').warn('子任务执行记录读取失败', {
        turnId,
        error: AppError.getMessage(error),
      })
    }
    if (!final) await this.projectAccounting(run, false)
  }

  /** 对账失败仅记录日志，不影响正文与业务执行结果。 */
  private async projectAccounting(run: ActiveConversationRun, final: boolean): Promise<void> {
    if (!run.handle) return
    try {
      await this.accounting.get(run)?.project(run.handle, final)
    } catch (error) {
      Log.tag('ConversationAccounting').warn('辅助请求用量尚未完整对账', {
        error,
      })
    }
  }

  private project(
    sink: ConversationStreamSink,
    text: ConversationTextBoard,
    run: ActiveConversationRun,
    event: ConversationSessionEvent
  ): void {
    // 压缩只占用组帧阶段，不影响回合、正文投影和交互身份。
    if (event.type === 'context-compaction') {
      if (event.phase === 'applied')
        sink.handleExecutionState({ kind: 'context-compacted', timestamp: event.timestamp })
      sink.handleExecutionState({
        kind: 'phase',
        teamPhase: event.phase === 'started' ? 'collecting-context' : 'building-prompt',
      })
      return
    }
    const previous = run.projector?.snapshot()
    const prior = previous?.runs[event.runId]
    if (run.projector && previous) {
      const next = run.projector.applyLive(event)
      run.presentation = next.runs[event.runId]
      this.projectText(text, previous, next)
    }
    switch (event.type) {
      case 'input-applied':
        if (event.inputId)
          sink.handleExecutionState({
            kind: 'input-applied',
            inputId: event.inputId,
          })
        break
      case 'model-retry': {
        run.retryingModel = true
        if (event.reason === 'output-limit') {
          sink.handleExecutionState({ kind: 'phase', teamPhase: 'retrying-output' })
          break
        }
        const {
          attempt,
          maxAttempts,
          retry,
        }: Omit<Extract<StreamStatePayload, { kind: 'reconnecting' }>, 'kind'> = event
        sink.handleExecutionState({
          kind: 'reconnecting',
          attempt,
          maxAttempts,
          retry,
        })
        break
      }
      case 'turn':
        // 用封段后首个实际组好的请求刷新占比，收到供应商 usage 后再校准。估算不参与计费。
        if (run.modelLimits && event.compactedInputTokens !== undefined)
          sink.handleExecutionState(
            contextUsageForRequest({
              turn: run.presentation?.turn ?? 0,
              model: run.modelId ?? '',
              inputTokens: event.compactedInputTokens,
              limits: run.modelLimits,
              timestamp: Date.now(),
            })
          )
        if (run.retryingModel || run.presentation?.turn === prior?.turn) break
        sink.handleExecutionState({
          kind: 'turn-start',
          turn: run.presentation?.turn ?? 0,
        })
        break
      case 'accepted':
        if (!run.retryingModel && run.presentation?.messages.length === prior?.messages.length)
          break
        run.retryingModel = false
        sink.handleExecutionState({
          kind: 'turn-end',
          turn: run.presentation?.turn ?? 0,
        })
        break
      case 'text':
        if (run.retryingModel || !prior?.preview) {
          run.retryingModel = false
          sink.handleExecutionState({
            kind: 'phase',
            teamPhase: 'synthesizing',
          })
        }
        break
      case 'interaction':
        this.lifecycle.board(run)?.open(event.runId, event.request)
        sink.handleExecutionState(awaitingState(event.runId, event.request))
        break
      case 'answer':
        sink.handleExecutionState({
          kind: 'phase',
          teamPhase: 'executing',
          interactionResolved: true,
        })
        break
      case 'state':
        // 重试请求紧跟 thinking，收到实际响应前保留重试原因。
        if (event.status === 'thinking' && run.retryingModel) break
        if (event.status === 'thinking' || event.status === 'executing')
          sink.handleExecutionState({
            kind: 'phase',
            teamPhase: event.status === 'thinking' ? 'researching' : 'executing',
          })
        else if (event.status === 'completed')
          sink.handleExecutionState({
            kind: 'phase',
            teamPhase: 'synthesizing',
          })
        break
      case 'usage':
        sink.handleExecutionState(
          usageTelemetryFromProvider(event, {
            turn: run.presentation?.turn ?? 0,
            provider: run.provider,
            model: run.modelId ?? '',
            timestamp: Date.now(),
          })
        )
        if (run.modelLimits)
          sink.handleExecutionState(
            contextUsageForRequest({
              turn: run.presentation?.turn ?? 0,
              model: run.modelId ?? '',
              inputTokens: event.inputTokens,
              limits: run.modelLimits,
              timestamp: Date.now(),
            })
          )
        break
    }
  }

  /** 将 Platform 展示快照映射为 Desktop 消息身份，不自行解释正文接纳或拼接增量。 */
  private projectText(
    text: ConversationTextBoard,
    previous: ActPresentation,
    next: ActPresentation
  ): void {
    for (const [runId, current] of Object.entries(next.runs)) {
      const prior = previous.runs[runId]
      if (
        prior?.preview &&
        prior.turnId &&
        (!current.preview || current.turnId !== prior.turnId) &&
        !current.messages.some((message) => message.turnId === prior.turnId)
      )
        text.settle({
          id: `conversation:${runId}:${prior.turnId}`,
          runId,
          turnId: prior.turnId,
          phase: 'rejected',
          text: '',
        })
      if (
        current.preview &&
        current.turnId &&
        (current.preview !== prior?.preview || current.turnId !== prior?.turnId)
      )
        text.preview({
          id: `conversation:${runId}:${current.turnId}`,
          runId,
          turnId: current.turnId,
          phase: 'preview',
          text: current.preview,
        })
      for (const message of current.messages) {
        if (prior?.messages.some((item) => item.turnId === message.turnId)) continue
        text.settle({
          id: `conversation:${runId}:${message.turnId}`,
          runId,
          turnId: message.turnId,
          phase: 'accepted',
          text: message.text,
        })
      }
    }
  }

  private async status(sessionId: string): ReturnType<SessionExecutionPort['status']> {
    const authorization = this.authorize()
    await this.storage.read(sessionId, authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    const run = this.lifecycle.current(sessionId)
    const pending =
      (run?.handle
        ? await this.withActiveHandle(run, (handle) => handle.session.inspect())
        : undefined
      )?.pending ?? []
    authorization.assertCurrent()
    const hasPendingInput = pending.some((item) => interactionKind(item) === 'input')
    const hasPendingConfirmation = pending.some((item) => interactionKind(item) !== 'input')
    return {
      hasPendingConfirmation,
      hasPendingInput,
      running: !!run,
      pendingPrompt: pending.length > 0,
      cancelRequested: !!run?.controller.signal.aborted,
      cancellable: !!run,
      queuedInputs: run?.presentation?.queuedInputIds.length ?? 0,
    }
  }

  private async pending(
    sessionId: string,
    kind: 'input' | 'confirmation'
  ): ReturnType<SessionExecutionPort['pending']> {
    const authorization = this.authorize()
    await this.storage.read(sessionId, authorization.account, authorization.assertCurrent)
    authorization.assertCurrent()
    const run = this.lifecycle.current(sessionId)
    const request = (
      run?.handle
        ? await this.withActiveHandle(run, (handle) => handle.session.inspect())
        : undefined
    )?.pending.find((item) => (interactionKind(item) === 'input') === (kind === 'input'))
    authorization.assertCurrent()
    return request
      ? { available: true, interaction: pendingSnapshot(request) }
      : { available: false }
  }

  private async cancel(sessionId: string): ReturnType<SessionExecutionPort['cancel']> {
    this.consolidation.invalidate(sessionId)
    const run = this.lifecycle.current(sessionId)
    // 迟到的停止操作仅作用于前台，不撤销已完成回合的复盘和审批卡。
    if (!run) return { aborted: false }
    run.controller.abort()
    run.handle?.session.cancel()
    // 取消等待资源结算；执行失败由聊天终态及原 completed 回执交付。
    await Promise.allSettled([run.completed])
    return {
      aborted: true,
      retainedInputIds: [...(run.presentation?.retainedInputIds ?? [])],
    }
  }
}

/** 创建 Desktop 主聊天的 Platform 会话控制面。 */
export function createConversationRuntime(
  options: ConversationRuntimeOptions
): ConversationRuntimeApi {
  return new ConversationRuntime(options)
}

/** 这一轮的结局：这一轮模型说出来的话按回合先后拼起来。 */
function runOutcome(
  request: ChatSendRequest,
  run: ActiveConversationRun,
  status: ConversationRunOutcome['status'],
  reason: Nullable<string>
): ConversationRunOutcome {
  const answer =
    status === 'completed' && run.brief
      ? run.brief.delivery().answer.trim()
      : (run.presentation?.messages ?? [])
          .map((message) => message.text.trim())
          .filter(Boolean)
          .join('\n\n')
  return {
    sessionId: request.sessionId,
    messageId: toNullable(request.message.messageId),
    status,
    answer,
    reason,
  }
}
