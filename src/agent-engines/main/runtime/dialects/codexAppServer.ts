/**
 * Codex app-server 方言：把 stdio JSON-RPC 通知与审批请求直译成 AgentEvent 子集。
 *
 * 传输相关性在 CodexAppServerClient；WAL/互斥/终态帧在 service/coordinator。
 */
import {
  isArray,
  isBoolean,
  isEmpty,
  isNonBlankString,
  isString,
  Log,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { asRecord, readRawString as readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import { desktopAgentExtensionTools } from '../AgentEngineExtensionTools'
import {
  EngineLocalizedAppError,
  resolveEngineErrorText,
  sameEngineText,
} from '../engineLocalizedText'
import { withEngineModeInstructions } from '../engineModeInstructions'
import { EngineConnectionLostError, EngineStopUnconfirmedError, isEngineRunUnconfirmedError } from '../EngineStopConfirmation'
import type {
  EngineApprovalKind,
  EngineApprovalVerdict,
  EngineComposerControlId,
  EngineDescriptor,
  EngineDialectAdapter,
  EngineLocalizedText,
  EngineModelCatalog,
  EngineModelOption,
  EnginePendingApproval,
  EnginePendingInput,
  EngineReasoningEffortOption,
  EngineReattachRequest,
  EngineStreamItem,
  EngineTurnRequest,
} from '../types'

import { AsyncPushQueue } from './AsyncPushQueue'
import {
  CodexAppServerClient,
  type CodexRpcEnvelope,
  type CodexRpcId,
} from './CodexAppServerClient'

interface PendingRpcApproval {
  rpcId: CodexRpcId
  kind: 'command' | 'decision' | 'permissions' | 'mcp-url'
  permissions?: Readonly<Record<string, unknown>>
  url?: string
}

interface CodexQuestion {
  id: string
  question: string
  options: readonly string[]
}

interface PendingRpcInput {
  rpcId: CodexRpcId
  input: EnginePendingInput
  questions: readonly CodexQuestion[]
  responseKind: 'answers' | 'mcp'
  schema?: Readonly<Record<string, unknown>>
}

function normalizeCodexQuestions(value: unknown): CodexQuestion[] {
  const questions = asArray(value).flatMap((candidate, index) => {
    const question = asRecord(candidate)
    const text = question ? readString(question, 'question') : null
    if (!question || !text) return []
    const options = asArray(question.options).flatMap((candidateOption) => {
      const option = asRecord(candidateOption)
      const label = option ? readString(option, 'label') : null
      return label ? [label] : []
    })
    return [{ id: readString(question, 'id') ?? `q${index}`, question: text, options }]
  })
  return questions.length > 0
    ? questions
    : [{ id: 'q0', question: 'Codex 需要你的补充信息。', options: [] }]
}

function formatCodexQuestions(questions: readonly CodexQuestion[]): string {
  return questions
    .map((question, index) =>
      [
        questions.length > 1 ? `${index + 1}. ${question.question}` : question.question,
        ...question.options.map(
          (option, optionIndex) => `${String.fromCharCode(65 + optionIndex)}. ${option}`
        ),
      ].join('\n')
    )
    .join('\n\n')
}

function codexAnswers(
  questions: readonly CodexQuestion[],
  rawAnswer: string
): Record<string, { answers: string[] }> {
  const lines = rawAnswer
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
  return Object.fromEntries(
    questions.map((question, index) => {
      const value = (
        questions.length === 1 ? rawAnswer.trim() : (lines[index] ?? rawAnswer.trim())
      ).replace(/^\d+[.)]\s*/u, '')
      const values = value
        .split(/[,，]/u)
        .map((answer) => answer.trim())
        .filter(Boolean)
        .map((answer) => {
          const optionIndex = /^[A-Z]$/iu.test(answer)
            ? answer.toUpperCase().charCodeAt(0) - 65
            : -1
          return question.options[optionIndex] ?? answer
        })
      return [question.id, { answers: values.length > 0 ? values : [''] }]
    })
  )
}

function normalizeMcpQuestions(
  message: string,
  schema: Readonly<Record<string, unknown>>
): CodexQuestion[] {
  const properties = asRecord(schema.properties)
  if (!properties) return [{ id: 'value', question: message, options: [] }]
  const questions = Object.entries(properties).flatMap(([id, raw]) => {
    const property = asRecord(raw)
    if (!property) return []
    const options = asArray(property.enum).flatMap((option) => (isString(option) ? [option] : []))
    return [
      {
        id,
        question:
          readString(property, 'description') ??
          readString(property, 'title') ??
          `${message} (${id})`,
        options,
      },
    ]
  })
  return questions.length > 0 ? questions : [{ id: 'value', question: message, options: [] }]
}

function mcpAnswerContent(
  schema: Readonly<Record<string, unknown>>,
  answers: Record<string, { answers: string[] }>
): Record<string, unknown> {
  const properties = asRecord(schema.properties)
  return Object.fromEntries(
    Object.entries(answers).map(([id, value]) => {
      const property = properties ? asRecord(properties[id]) : null
      const expectsArray = property?.type === 'array'
      return [id, expectsArray ? value.answers : (value.answers[0] ?? '')]
    })
  )
}

interface TerminalWaiter {
  resolve(state: 'completed' | 'aborted' | 'failed'): void
  reject(error: unknown): void
}

function asArray(value: unknown): unknown[] {
  return isArray(value) ? value : []
}

function threadFromResult(result: unknown): Nullable<Record<string, unknown>> {
  const root = asRecord(result)
  return root ? asRecord(root.thread) : null
}

function turnFromResult(result: unknown): Nullable<Record<string, unknown>> {
  const root = asRecord(result)
  return root ? asRecord(root.turn) : null
}

function latestTurn(thread: Record<string, unknown>): Nullable<Record<string, unknown>> {
  return toNullable(asArray(thread.turns).map(asRecord).filter(Boolean).at(-1))
}

function turnText(turn: Record<string, unknown>): string {
  return asArray(turn.items)
    .map(asRecord)
    .filter((item) => item?.type === 'agentMessage' && isString(item.text))
    .map((item) => item?.text as string)
    .join('')
}

function terminalState(turn: Record<string, unknown>): 'completed' | 'aborted' | 'failed' | null {
  if (turn.status === 'completed') return 'completed'
  if (turn.status === 'interrupted') return 'aborted'
  if (turn.status === 'failed') return 'failed'
  return null
}

/**
 * `model/list` 的一条 `Model` → 中立模型项（字段名逐字对齐生成出来的 v2 协议 schema）。
 *
 * `supportsPersonality` 必须搬过来：协议是**逐模型**给这一格的（实测默认模型 gpt-5.6-sol 为
 * false，只有 gpt-5.5 及更早为 true）。第一版把它丢了，于是默认模型上渲染出一个引擎读不到的
 * 「语气」选择器——请求带 personality 被静默忽略，界面却一直显示已选。只有协议**明确说不支持**
 * 才剔除：字段缺席时不猜（留给引擎级声明兜底）。
 */
function toEngineModelOption(record: Record<string, unknown>): Nullable<EngineModelOption> {
  const value = readString(record, 'id')
  if (!value) return null
  const unsupportedControlIds: EngineComposerControlId[] =
    isBoolean(record.supportsPersonality) && !record.supportsPersonality ? ['personality'] : []
  const efforts: EngineReasoningEffortOption[] = asArray(record.supportedReasoningEfforts)
    .map(asRecord)
    .flatMap((option) => {
      const effort = option ? readString(option, 'reasoningEffort') : null
      if (!effort) return []
      return [
        {
          value: effort,
          label: effort,
          description: option ? readString(option, 'description') : null,
        },
      ]
    })
  return {
    value,
    label: readString(record, 'displayName') ?? value,
    description: readString(record, 'description'),
    isDefault: isBoolean(record.isDefault) ? record.isDefault : false,
    reasoningEfforts: efforts,
    defaultReasoningEffort: readString(record, 'defaultReasoningEffort'),
    unsupportedControlIds,
  }
}

/**
 * 审批档 → 本轮的沙箱与审批策略。**这是全文件唯一一处把 Velar 的安全轴翻译成 codex 旗标的地方。**
 *
 * `default` = 工作区可写 + 越权时弹原生确认卡（`on-request`）。
 * `full-access` = 原生 `danger-full-access` + `never`：沙箱边界撤掉、一次都不问
 * （2026-08-07 用户签字放开，判据见 `EngineSandboxProfileId` 与 descriptors 文件头）。
 *
 * 目标与计划模式只改变任务姿态，沙箱恒只由审批档决定。
 */
function resolveCodexSandbox(
  sandboxProfile: EngineTurnRequest['sandboxProfile'],
  workspaceRoot: string
): {
  approvalPolicy: 'never' | 'on-request'
  sandbox: string
  sandboxPolicy: Record<string, unknown>
} {
  if (sandboxProfile === 'full-access')
    return {
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
      sandboxPolicy: { type: 'dangerFullAccess' },
    }
  return {
    approvalPolicy: 'on-request',
    sandbox: 'workspace-write',
    sandboxPolicy: {
      type: 'workspaceWrite',
      writableRoots: [workspaceRoot],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  }
}

function approvalKind(method: string): EngineApprovalKind {
  if (method.includes('fileChange') || method === 'applyPatchApproval') return 'apply-patch'
  if (method.includes('commandExecution') || method === 'execCommandApproval') return 'command-exec'
  return 'unknown'
}

function stableApprovalId(method: string, params: Record<string, unknown>): string {
  if (method === 'applyPatchApproval' || method === 'execCommandApproval')
    return `codex:${String(params.conversationId)}:${String(params.callId)}:${String(params.approvalId ?? method)}`
  return `codex:${String(params.threadId)}:${String(params.turnId)}:${String(params.itemId)}:${String(params.approvalId ?? method)}`
}

/**
 * 确认卡标题：**多语**（第四轮 ⑤）。
 *
 * 这一格经协调器落进 `awaitingConfirmation`，是用户可见的确认卡正文；上一版写死中文，en-US 界面
 * 必然出中文。命令原文（`params.command`）不翻译——那是要照着读的字面量。
 */
function approvalTitle(method: string, params: Record<string, unknown>): EngineLocalizedText {
  if (method.includes('fileChange') || method === 'applyPatchApproval')
    return {
      'zh-CN': 'Codex 请求修改工作区文件',
      'en-US': 'Codex wants to modify files in the workspace',
    }
  const command = params.command
  const commandText = isString(command) ? command : isArray(command) ? command.join(' ') : null
  if (!commandText)
    return { 'zh-CN': 'Codex 请求执行命令', 'en-US': 'Codex wants to run a command' }
  return {
    'zh-CN': `Codex 请求执行：${commandText}`,
    'en-US': `Codex wants to run: ${commandText}`,
  }
}

function approvalDetail(params: Record<string, unknown>): Nullable<EngineLocalizedText> {
  // 引擎给的 reason 是它自己的话，Velar 不代它翻译；只有 Velar 加的标签逐语言写。
  const reason = readString(params, 'reason')
  const cwd = readString(params, 'cwd')
  if (!reason && !cwd) return null
  const compose = (cwdLabel: string): string =>
    [reason, cwd ? `${cwdLabel}${cwd}` : null].filter(Boolean).join('\n')
  return { 'zh-CN': compose('工作目录：'), 'en-US': compose('Working directory: ') }
}

type CodexClientPort = Pick<CodexAppServerClient, 'request' | 'notify' | 'respond' | 'onEnvelope' | 'close'>

interface CodexDialectDependencies {
  createClient?: (descriptor: EngineDescriptor, signal?: AbortSignal) => Promise<CodexClientPort>
  stopConfirmationTimeoutMs?: number
}

export class CodexAppServerDialect implements EngineDialectAdapter {
  public readonly dialect = 'codex-app-server' as const
  private readonly log = Log.tag('CodexAppServerDialect')

  private client: Nullable<CodexClientPort> = null
  private removeClientListener: Nullable<() => void> = null
  private output: Nullable<AsyncPushQueue<EngineStreamItem>> = null
  private terminalWaiter: Nullable<TerminalWaiter> = null
  private terminalPromise: Nullable<Promise<'completed' | 'aborted' | 'failed'>> = null
  private cancellation: Nullable<Promise<void>> = null
  private activeTransportError: Nullable<EngineConnectionLostError> = null
  private pendingTurnEnvelopes: CodexRpcEnvelope[] = []
  private readonly pendingApprovals = new Map<string, PendingRpcApproval>()
  private readonly pendingInputs = new Map<string, PendingRpcInput>()
  private activeThreadId: Nullable<string> = null
  private activeTurnId: Nullable<string> = null
  private activeVelarTurnSeq = 0
  private activeSignal: Nullable<AbortSignal> = null
  private activeWorkspaceRoot: Nullable<string> = null
  private seq = 0

  constructor(
    private readonly descriptor: EngineDescriptor,
    private readonly dependencies: CodexDialectDependencies = {}
  ) {}

  public startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem> {
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = 0
    void this.runTurn(request, output)
    return output
  }

  public reattach(request: EngineReattachRequest): AsyncIterable<EngineStreamItem> {
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = request.lastEventSeq
    void this.resumeOrphan(request, output)
    return output
  }

  public async approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void> {
    const pending = this.pendingApprovals.get(approvalId)
    if (!pending || !this.client)
      throw new AppError('NOT_FOUND', 'Codex 审批已失效或尚未由 app-server 重发。', undefined, {
        approvalId,
      })
    this.pendingApprovals.delete(approvalId)
    if (pending.kind === 'permissions') {
      this.client.respond(
        pending.rpcId,
        verdict.approved
          ? {
              permissions: pending.permissions ?? {},
              scope: 'turn',
              strictAutoReview: true,
            }
          : {
              permissions: { fileSystem: null, network: null },
              scope: 'turn',
              strictAutoReview: true,
            }
      )
      return
    }
    if (pending.kind === 'mcp-url') {
      if (verdict.approved && pending.url) {
        const { shell } = await import('electron')
        await shell.openExternal(pending.url)
        this.client.respond(pending.rpcId, { action: 'accept' })
      } else {
        this.client.respond(pending.rpcId, { action: 'decline' })
      }
      return
    }
    if (pending.kind === 'command') {
      this.client.respond(
        pending.rpcId,
        verdict.approved
          ? { decision: 'approved' }
          : { decision: { denied: { rejection: verdict.message ?? '用户拒绝了这项操作。' } } }
      )
      return
    }
    this.client.respond(pending.rpcId, {
      decision: verdict.approved ? 'accept' : 'decline',
    })
  }

  public listPendingInputs(): readonly EnginePendingInput[] {
    return [...this.pendingInputs.values()].map((pending) => pending.input)
  }

  public async provideInput(inputId: string, answer: string): Promise<void> {
    const pending = this.pendingInputs.get(inputId)
    if (!pending || !this.client)
      throw new AppError('NOT_FOUND', 'Codex 的提问已失效或 app-server 已断开。', undefined, {
        inputId,
      })
    this.pendingInputs.delete(inputId)
    const answers = codexAnswers(pending.questions, answer)
    this.client.respond(
      pending.rpcId,
      pending.responseKind === 'mcp'
        ? { action: 'accept', content: mcpAnswerContent(pending.schema ?? {}, answers) }
        : { answers }
    )
  }

  public cancel(): Promise<void> {
    if (this.cancellation) return this.cancellation
    const cancellation = this.confirmCancellation()
    this.cancellation = cancellation
    const clear = () => {
      if (this.cancellation === cancellation) this.cancellation = null
    }
    void cancellation.then(clear, clear)
    return cancellation
  }

  private async confirmCancellation(): Promise<void> {
    const client = this.client
    const terminal = this.terminalPromise
    this.pendingApprovals.clear()
    for (const pending of this.pendingInputs.values())
      client?.respond(pending.rpcId,
        pending.responseKind === 'mcp' ? { action: 'cancel' } : { answers: {} })
    this.pendingInputs.clear()
    if (!client) return

    const timers = new TimerScope({ name: 'CodexStopConfirmation' })
    try {
      const stop = async () => {
        if (!this.activeThreadId || !this.activeTurnId) {
          // Before a native turn id exists, wait for the owned process to exit.
          this.removeClientListener?.()
          this.removeClientListener = null
          await client.close()
          if (this.client === client) this.client = null
          this.terminalWaiter?.resolve('aborted')
          return
        }
        await client.request('turn/interrupt', {
          threadId: this.activeThreadId, turnId: this.activeTurnId,
        })
        // RPC acceptance is not a terminal acknowledgement.
        if (!terminal) throw new EngineStopUnconfirmedError()
        await terminal
      }
      await timers.withTimeout(this.dependencies.stopConfirmationTimeoutMs ?? 15_000, stop)
    } catch (error) {
      const failure = error instanceof EngineStopUnconfirmedError
        ? error : new EngineStopUnconfirmedError(error)
      this.terminalWaiter?.reject(failure)
      throw failure
    } finally {
      timers.dispose()
    }
  }

  /**
   * 问 Codex 自己的模型目录（含每个模型自报的推理档）。
   *
   * 复用常驻 app-server 连接，不额外起进程。任何失败收敛成 `available: false`：宁可不显示模型
   * 选择器，也不能显示一份编造的型号清单（协议里推理档本来就是「模型自报的字符串」）。
   */
  public async listModels(): Promise<EngineModelCatalog> {
    try {
      const client = await this.ensureClient()
      const response = asRecord(await client.request('model/list', { includeHidden: false }))
      const models = asArray(response?.data)
        .map(asRecord)
        .flatMap((record) => {
          if (!record) return []
          const option = toEngineModelOption(record)
          return option ? [option] : []
        })
      const available = !isEmpty(models)
      return {
        engineId: this.descriptor.id,
        available,
        // Velar 自己写的那一句 → 逐语言写全；这一格是模型菜单里那行禁用诊断的正文（用户可见）。
        reason: available
          ? null
          : {
              'zh-CN': 'Codex 未上报可用模型。',
              'en-US': 'Codex reported no available models.',
            },
        models,
      }
    } catch (error) {
      return {
        engineId: this.descriptor.id,
        available: false,
        // 失败原因可能来自 Velar（带多语）也可能是 CLI 原文（原样透传，不代它翻译）。
        reason: resolveEngineErrorText(error),
        models: [],
      }
    }
  }

  public async close(): Promise<void> {
    await this.cancel()
    this.removeClientListener?.()
    this.removeClientListener = null
    await this.client?.close()
    this.client = null
    this.pendingApprovals.clear()
    this.pendingInputs.clear()
  }

  private async runTurn(
    request: EngineTurnRequest,
    output: AsyncPushQueue<EngineStreamItem>
  ): Promise<void> {
    this.output = output
    this.activeTransportError = null
    this.activeTurnId = null
    this.activeThreadId = request.engineSessionId
    this.pendingTurnEnvelopes = []
    this.activeSignal = request.signal
    this.activeWorkspaceRoot = request.workspaceRoot
    this.activeVelarTurnSeq = request.turnSeq
    const onAbort = () => {
      void this.cancel().catch((error: unknown) => output.fail(AppError.from(error)))
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      request.signal.throwIfAborted()
      const client = await this.ensureClient(request.signal)
      request.signal.throwIfAborted()
      const { approvalPolicy, sandbox, sandboxPolicy } = resolveCodexSandbox(
        request.sandboxProfile,
        request.workspaceRoot
      )
      // 可写根走 `sandboxPolicy.writableRoots`（协议里真有这一格）。此前三处还各传了一个
      // `runtimeProjectRoots`，而 `codex app-server generate-json-schema` 生成的
      // thread/start、thread/resume、turn/start 三份 params 里**都没有这个字段**——它要么被静默
      // 忽略、要么将来严格校验时被拒，写它的人以为多绑了一个可写根，其实一个都没绑。已删除。
      const thread = request.engineSessionId
        ? threadFromResult(
            await client.request('thread/resume', {
              threadId: request.engineSessionId,
              cwd: request.workspaceRoot,
              approvalPolicy,
              approvalsReviewer: 'user',
              sandbox,
              model: toOptional(request.overrides.model),
              personality: toOptional(request.overrides.personality),
            })
          )
        : threadFromResult(
            await client.request('thread/start', {
              cwd: request.workspaceRoot,
              approvalPolicy,
              approvalsReviewer: 'user',
              sandbox,
              ephemeral: false,
              dynamicTools: desktopAgentExtensionTools.codexSpecs(),
              model: toOptional(request.overrides.model),
              personality: toOptional(request.overrides.personality),
            })
          )
      const threadId = thread ? readString(thread, 'id') : null
      if (!threadId)
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex 未返回 thread id。',
          'en-US': 'Codex returned no thread id.',
        })
      this.activeThreadId = threadId
      await request.onEngineSessionId(threadId)
      request.signal.throwIfAborted()

      await this.applyThreadGoal(client, threadId, request)
      request.signal.throwIfAborted()

      const terminal = this.createTerminalWaiter()
      const turn = turnFromResult(
        await client.request('turn/start', {
          threadId,
          input: [{ type: 'text', text: withEngineModeInstructions(request), text_elements: [] }],
          cwd: request.workspaceRoot,
          approvalPolicy,
          approvalsReviewer: 'user',
          effort: toOptional(request.overrides.reasoningEffort),
          model: toOptional(request.overrides.model),
          personality: toOptional(request.overrides.personality),
          sandboxPolicy,
        })
      )
      this.activateTurn(turn ? readString(turn, 'id') : null)
      const state = await terminal
      if (state === 'aborted')
        throw new EngineLocalizedAppError('EXECUTION_ABORTED', {
          'zh-CN': 'Codex turn 已中止。',
          'en-US': 'The Codex turn was stopped.',
        })
      if (state === 'failed')
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex turn 执行失败。',
          'en-US': 'The Codex turn failed.',
        })
      output.end()
    } catch (error) {
      if (this.activeTransportError) error = this.activeTransportError
      if (request.signal.aborted && this.cancellation) {
        try { await this.cancellation } catch (failure) { error = failure }
      }
      if (request.signal.aborted && !isEngineRunUnconfirmedError(error)) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      this.clearActiveRun(output)
    }
  }

  /**
   * 目标模式 → 原生 `thread/goal/set`；关掉时显式 `thread/goal/clear`。
   *
   * 必须成对：goal 是**线程级**状态，只在打开时 set 而不在关闭时 clear，用户关掉开关之后
   * 后续每一轮都还挂着上次的目标（表现成「关不掉的目标模式」）。
   *
   * 目标正文缺省时用本轮 prompt 当 objective：产品语义就是「把这条消息当目标」。
   * 失败只留 notice 不中断本轮——目标面是增强，不是发消息的前提。
   */
  private async applyThreadGoal(
    client: CodexClientPort,
    threadId: string,
    request: EngineTurnRequest
  ): Promise<void> {
    try {
      if (!request.overrides.goalMode) {
        await client.request('thread/goal/clear', { threadId })
        return
      }
      const objective = isNonBlankString(request.overrides.goalObjective)
        ? request.overrides.goalObjective
        : request.prompt
      const toolCallId = `${threadId}:goal`
      this.output?.push({
        seq: this.nextSeq(),
        type: 'tool-start',
        toolCallId,
        toolName: 'goal:create',
        args: { objective },
      })
      await client.request('thread/goal/set', { threadId, objective, status: 'active' })
      this.output?.push({
        seq: this.nextSeq(),
        type: 'tool-done',
        toolCallId,
        result: { goal: { objective, status: 'active' } },
      })
    } catch (error) {
      this.output?.push({
        seq: this.nextSeq(),
        type: 'notice',
        kind: 'engine-goal-mode-unavailable',
        payload: {
          engineId: this.descriptor.id,
          message: 'Codex 原生目标面本轮未生效（已按普通一轮继续）。',
          error: AppError.from(error).message,
        },
      })
    }
  }

  private async resumeOrphan(
    request: EngineReattachRequest,
    output: AsyncPushQueue<EngineStreamItem>
  ): Promise<void> {
    this.output = output
    this.activeTransportError = null
    this.activeTurnId = null
    this.activeThreadId = request.engineSessionId
    this.pendingTurnEnvelopes = []
    this.activeSignal = request.signal
    this.activeWorkspaceRoot = request.workspaceRoot
    this.activeVelarTurnSeq = request.turnSeq
    const onAbort = () => {
      void this.cancel().catch((error: unknown) => output.fail(AppError.from(error)))
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      request.signal.throwIfAborted()
      const client = await this.ensureClient(request.signal)
      request.signal.throwIfAborted()
      this.activeThreadId = request.engineSessionId
      const terminal = this.createTerminalWaiter()
      // 重连是**回去收一轮已经在跑/已经结束的结果**，不是起新活：这里恒用最紧的一档
      // （工作区可写 + 按需询问）。重连请求里没有审批档（`EngineReattachRequest` 不带），
      // 也不该从别处猜一个——猜错的方向必须是「更紧」，不是「更松」。
      await client.request('thread/resume', {
        threadId: request.engineSessionId,
        cwd: request.workspaceRoot,
        approvalPolicy: 'on-request',
        approvalsReviewer: 'user',
        sandbox: 'workspace-write',
      })
      request.signal.throwIfAborted()

      const thread = threadFromResult(
        await client.request('thread/read', {
          threadId: request.engineSessionId,
          includeTurns: true,
        })
      )
      const turn = thread ? latestTurn(thread) : null
      request.signal.throwIfAborted()
      if (!turn)
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex reattach 未读到原生 turn。',
          'en-US': 'Codex reattach could not read the native turn.',
        })
      this.activateTurn(readString(turn, 'id'))

      const suffix = turnText(turn).slice(request.deliveredTextChars)
      if (suffix) output.push({ seq: this.nextSeq(), type: 'text-delta', text: suffix })

      const persistedState = terminalState(turn)
      const state = persistedState ?? (await terminal)
      request.onTerminalState(state)
      if (state === 'failed')
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex 原生 turn 已失败。',
          'en-US': 'The native Codex turn already failed.',
        })
      output.end()
    } catch (error) {
      if (this.activeTransportError) error = this.activeTransportError
      if (request.signal.aborted && this.cancellation) {
        try { await this.cancellation } catch (failure) { error = failure }
      }
      if (request.signal.aborted && !isEngineRunUnconfirmedError(error)) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      this.clearActiveRun(output)
    }
  }

  private async ensureClient(signal?: AbortSignal): Promise<CodexClientPort> {
    if (this.client) return this.client
    const client = await (this.dependencies.createClient ?? CodexAppServerClient.create)(this.descriptor, signal)
    this.client = client
    this.removeClientListener = client.onEnvelope((envelope) => {
      if (this.client === client) this.handleEnvelope(envelope)
    })
    return client
  }

  /** turn/start 或 thread/read 的返回值是当前原生轮次的身份权威。 */
  private activateTurn(turnId: Nullable<string>): void {
    if (!turnId) throw new EngineLocalizedAppError('EXECUTION_FAILED', {
      'zh-CN': 'Codex 未返回可识别的 turn id。',
      'en-US': 'Codex returned no identifiable turn id.',
    })
    this.activeTurnId = turnId
    const pending = this.pendingTurnEnvelopes
    this.pendingTurnEnvelopes = []
    for (const envelope of pending) this.handleEnvelope(envelope)
  }

  private handleEnvelope(envelope: CodexRpcEnvelope): void {
    const method = envelope.method
    const params = asRecord(envelope.params)
    if (!method || !params) return

    if (method === 'transport/error') {
      this.removeClientListener?.()
      this.removeClientListener = null
      this.client = null
      const failure = new EngineConnectionLostError(params.error)
      this.activeTransportError = failure
      this.terminalWaiter?.reject(failure)
      return
    }
    const threadId = readString(params, 'threadId')
    if (threadId && this.activeThreadId && threadId !== this.activeThreadId) return
    // 通知可以先于 start/read RPC 回包；等身份确定后再按当前轮次投影。
    if (this.output && !this.activeTurnId) {
      this.pendingTurnEnvelopes.push(envelope)
      return
    }
    const turn = method.startsWith('turn/') ? asRecord(params.turn) : null
    const turnId = readString(params, 'turnId') ?? (turn ? readString(turn, 'id') : null)
    if (turnId && this.activeTurnId && turnId !== this.activeTurnId) return

    if (envelope.id !== undefined && this.isApprovalMethod(method)) {
      this.handleApprovalRequest(method, envelope.id, params)
      return
    }

    if (envelope.id !== undefined && method === 'item/permissions/requestApproval') {
      this.handlePermissionsRequest(envelope.id, params)
      return
    }

    if (envelope.id !== undefined && method === 'item/tool/requestUserInput') {
      this.handleInputRequest(envelope.id, params)
      return
    }

    if (envelope.id !== undefined && method === 'mcpServer/elicitation/request') {
      this.handleMcpElicitation(envelope.id, params)
      return
    }

    if (envelope.id !== undefined && method === 'item/tool/call') {
      void this.handleDynamicToolCall(envelope.id, params)
      return
    }

    if (!this.output) return
    if (method === 'item/agentMessage/delta') {
      const delta = readString(params, 'delta')
      if (delta) this.output.push({ seq: this.nextSeq(), type: 'text-delta', text: delta })
      return
    }
    if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
      const delta = readString(params, 'delta')
      if (delta)
        this.output.push({
          seq: this.nextSeq(),
          type: 'reasoning-delta',
          id: readString(params, 'itemId') ?? 'codex-reasoning',
          text: delta,
        })
      return
    }
    if (
      method === 'item/commandExecution/outputDelta' ||
      method === 'item/fileChange/outputDelta'
    ) {
      const delta = readString(params, 'delta')
      const itemId = readString(params, 'itemId')
      if (delta && itemId)
        this.output.push({
          seq: this.nextSeq(),
          type: 'tool-progress',
          toolCallId: itemId,
          chunk: delta,
        })
      return
    }
    if (method === 'item/started') {
      const item = asRecord(params.item)
      if (item) this.translateItemStart(item)
      return
    }
    if (method === 'item/completed') {
      const item = asRecord(params.item)
      if (item) this.translateItemDone(item)
      return
    }
    if (method === 'turn/started') {
      const turn = asRecord(params.turn)
      this.activeTurnId = turn ? readString(turn, 'id') : this.activeTurnId
      return
    }
    if (method === 'turn/plan/updated') {
      this.translatePlanUpdate(params)
      return
    }
    if (method === 'turn/completed') {
      const turn = asRecord(params.turn)
      const state = turn ? terminalState(turn) : 'failed'
      this.terminalWaiter?.resolve(state ?? 'failed')
      return
    }
    if (method === 'error' && params.willRetry !== true) {
      this.terminalWaiter?.reject(
        new EngineLocalizedAppError(
          'EXECUTION_FAILED',
          {
            'zh-CN': 'Codex app-server 报告 turn 错误。',
            'en-US': 'The Codex app-server reported a turn error.',
          },
          undefined,
          { error: params.error }
        )
      )
      return
    }

  }

  private handleApprovalRequest(
    method: string,
    rpcId: CodexRpcId,
    params: Record<string, unknown>
  ): void {
    if (!this.output || this.activeSignal?.aborted) {
      this.client?.respond(rpcId, {
        decision:
          method === 'applyPatchApproval' || method === 'execCommandApproval'
            ? { denied: { rejection: '运行已中止。' } }
            : 'cancel',
      })
      return
    }
    const approvalId = stableApprovalId(method, params)
    this.pendingApprovals.set(approvalId, {
      rpcId,
      kind:
        method === 'applyPatchApproval' || method === 'execCommandApproval'
          ? 'command'
          : 'decision',
    })
    const approval: EnginePendingApproval = {
      approvalId,
      turnSeq: this.activeVelarTurnSeq,
      kind: approvalKind(method),
      title: approvalTitle(method, params),
      detail: approvalDetail(params),
      payload: { method, ...params },
      requestedAt: Date.now(),
    }
    this.output.push({
      seq: this.nextSeq(),
      kind: 'approval-request',
      approval,
    })
  }

  private handlePermissionsRequest(rpcId: CodexRpcId, params: Record<string, unknown>): void {
    if (!this.output || this.activeSignal?.aborted) {
      this.client?.respond(rpcId, {
        permissions: { fileSystem: null, network: null },
        scope: 'turn',
        strictAutoReview: true,
      })
      return
    }
    const approvalId = `codex:${String(params.threadId)}:${String(params.turnId)}:permissions`
    const permissions = asRecord(params.permissions) ?? {}
    this.pendingApprovals.set(approvalId, { rpcId, kind: 'permissions', permissions })
    this.output.push({
      seq: this.nextSeq(),
      kind: 'approval-request',
      approval: {
        approvalId,
        turnSeq: this.activeVelarTurnSeq,
        kind: 'command-exec',
        title: {
          'zh-CN': 'Codex 请求本轮使用额外权限',
          'en-US': 'Codex requests additional permissions for this turn',
        },
        detail: approvalDetail(params),
        payload: { method: 'item/permissions/requestApproval', ...params },
        requestedAt: Date.now(),
      },
    })
  }

  private handleInputRequest(rpcId: CodexRpcId, params: Record<string, unknown>): void {
    if (!this.output || this.activeSignal?.aborted) {
      this.client?.respond(rpcId, { answers: {} })
      return
    }
    const questions = normalizeCodexQuestions(params.questions)
    const inputId = `codex-input:${this.activeVelarTurnSeq}:${String(params.itemId ?? rpcId)}`
    const pendingInput: EnginePendingInput = {
      inputId,
      turnSeq: this.activeVelarTurnSeq,
      question: formatCodexQuestions(questions),
      requestedAt: Date.now(),
    }
    this.pendingInputs.set(inputId, {
      rpcId,
      input: pendingInput,
      questions,
      responseKind: 'answers',
    })
    this.output.push({ seq: this.nextSeq(), kind: 'input-request', input: pendingInput })
  }

  private handleMcpElicitation(rpcId: CodexRpcId, params: Record<string, unknown>): void {
    if (!this.output || this.activeSignal?.aborted) {
      this.client?.respond(rpcId, { action: 'cancel' })
      return
    }
    const message = readString(params, 'message') ?? '外部工具需要补充信息。'
    const mode = readString(params, 'mode')
    if (mode === 'url') {
      const url = readString(params, 'url')
      if (!url) {
        this.client?.respond(rpcId, { action: 'decline' })
        return
      }
      const approvalId = `codex:${String(params.threadId)}:${String(params.turnId)}:mcp-url`
      this.pendingApprovals.set(approvalId, { rpcId, kind: 'mcp-url', url })
      this.output.push({
        seq: this.nextSeq(),
        kind: 'approval-request',
        approval: {
          approvalId,
          turnSeq: this.activeVelarTurnSeq,
          kind: 'tool-use',
          title: {
            'zh-CN': '外部工具请求打开网页',
            'en-US': 'An external tool wants to open a web page',
          },
          detail: sameEngineText(`${message}\n${url}`),
          payload: { method: 'mcpServer/elicitation/request', ...params },
          requestedAt: Date.now(),
        },
      })
      return
    }
    const schema = asRecord(params.requestedSchema) ?? {}
    const questions = normalizeMcpQuestions(message, schema)
    const inputId = `codex-input:${this.activeVelarTurnSeq}:mcp:${String(params.itemId ?? rpcId)}`
    const pendingInput: EnginePendingInput = {
      inputId,
      turnSeq: this.activeVelarTurnSeq,
      question: formatCodexQuestions(questions),
      requestedAt: Date.now(),
    }
    this.pendingInputs.set(inputId, {
      rpcId,
      input: pendingInput,
      questions,
      responseKind: 'mcp',
      schema,
    })
    this.output.push({ seq: this.nextSeq(), kind: 'input-request', input: pendingInput })
  }

  private async handleDynamicToolCall(
    rpcId: CodexRpcId,
    params: Record<string, unknown>
  ): Promise<void> {
    const client = this.client
    const projectRoot = this.activeWorkspaceRoot
    const toolName = readString(params, 'tool') ?? ''
    if (!client || !projectRoot || !desktopAgentExtensionTools.matches(toolName)) {
      client?.respond(rpcId, {
        success: false,
        contentItems: [{ type: 'inputText', text: '未知扩展工具或引擎会话已结束。' }],
      })
      return
    }
    try {
      const result = await desktopAgentExtensionTools.execute(
        projectRoot,
        toolName,
        params.arguments
      )
      client.respond(rpcId, {
        success: true,
        contentItems: [{ type: 'inputText', text: JSON.stringify(result) }],
      })
    } catch (error) {
      client.respond(rpcId, {
        success: false,
        contentItems: [{ type: 'inputText', text: AppError.from(error).message }],
      })
    }
  }

  private translateItemStart(item: Record<string, unknown>): void {
    if (!this.output) return
    const itemId = readString(item, 'id')
    const type = readString(item, 'type')
    if (!itemId || !type) return

    if (type === 'commandExecution') {
      this.output.push({
        seq: this.nextSeq(),
        type: 'tool-start',
        toolCallId: itemId,
        toolName: 'project:run',
        args: {
          command: item.command,
          cwd: item.cwd,
        },
      })
    } else if (type === 'fileChange') {
      this.output.push({
        seq: this.nextSeq(),
        type: 'tool-start',
        toolCallId: itemId,
        toolName: 'project:edit',
        args: { changes: item.changes },
      })
    } else if (type === 'mcpToolCall' || type === 'dynamicToolCall') {
      this.output.push({
        seq: this.nextSeq(),
        type: 'tool-start',
        toolCallId: itemId,
        toolName:
          type === 'mcpToolCall'
            ? `mcp:${String(item.server)}/${String(item.tool)}`
            : desktopAgentExtensionTools.matches(String(item.tool))
              ? desktopAgentExtensionTools.identity
              : `dynamic:${String(item.tool)}`,
        args: asRecord(item.arguments) ?? {},
      })
    }
  }

  private translateItemDone(item: Record<string, unknown>): void {
    if (!this.output) return
    const itemId = readString(item, 'id')
    const type = readString(item, 'type')
    if (!itemId || !type) return
    if (
      type !== 'commandExecution' &&
      type !== 'fileChange' &&
      type !== 'mcpToolCall' &&
      type !== 'dynamicToolCall'
    )
      return

    const status = readString(item, 'status')
    this.output.push({
      seq: this.nextSeq(),
      type: 'tool-done',
      toolCallId: itemId,
      result: item,
      error:
        status === 'failed' || status === 'declined'
          ? `${type} ${status === 'declined' ? '被拒绝' : '执行失败'}。`
          : undefined,
    })
  }

  private translatePlanUpdate(params: Record<string, unknown>): void {
    if (!this.output) return
    const turnId = readString(params, 'turnId') ?? this.activeTurnId ?? 'current'
    const toolCallId = `${turnId}:plan`
    const plan = asArray(params.plan).flatMap((candidate) => {
      const step = asRecord(candidate)
      const title = step ? readString(step, 'step') : null
      if (!step || !title) return []
      return [
        {
          step: title,
          status: step.status === 'inProgress' ? 'in_progress' : step.status,
        },
      ]
    })
    const args = {
      explanation: readString(params, 'explanation') ?? undefined,
      plan,
    }
    this.output.push({
      seq: this.nextSeq(),
      type: 'tool-start',
      toolCallId,
      toolName: 'plan:update',
      args,
    })
    this.output.push({
      seq: this.nextSeq(),
      type: 'tool-done',
      toolCallId,
      result: args,
    })
  }

  private isApprovalMethod(method: string): boolean {
    return (
      method === 'item/commandExecution/requestApproval' ||
      method === 'item/fileChange/requestApproval' ||
      method === 'applyPatchApproval' ||
      method === 'execCommandApproval'
    )
  }

  private createTerminalWaiter(): Promise<'completed' | 'aborted' | 'failed'> {
    const terminal = new Promise<'completed' | 'aborted' | 'failed'>((resolve, reject) => {
      this.terminalWaiter = { resolve, reject }
    })
    this.terminalPromise = terminal
    // A transport can fail while turn/start is still pending.
    void terminal.catch((error) => this.log.debug('Codex terminal observation failed', { error }))
    return terminal
  }

  private clearActiveRun(output: AsyncPushQueue<EngineStreamItem>): void {
    if (this.output !== output) return
    this.output = null
    this.activeTransportError = null
    this.pendingTurnEnvelopes = []
    this.terminalWaiter = null
    this.terminalPromise = null
    this.activeSignal = null
    this.activeWorkspaceRoot = null
    this.activeTurnId = null
    this.activeVelarTurnSeq = 0
  }

  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }
}
