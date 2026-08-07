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
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  asRecord,
  readRawString as readString,
} from '@velaros-ai/core/utils/unknownJsonRecord'

import { EngineLocalizedAppError, resolveEngineErrorText } from '../engineLocalizedText'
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
  legacy: boolean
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
 * 这里曾有一个 `readOnlySandboxPolicy()`，目标模式打开时把本轮沙箱降到只读（2026-08-06 删）：
 * 「目标模式」= 把这条消息当目标交给引擎推进，**不含**沙箱降级。目标模式现在只映射
 * 原生 `thread/goal/set`，沙箱只由审批档决定。
 */
function resolveCodexSandbox(
  sandboxProfile: EngineTurnRequest['sandboxProfile'],
  workspaceRoot: string
): { approvalPolicy: 'never' | 'on-request'; sandbox: string; sandboxPolicy: Record<string, unknown> } {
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

export class CodexAppServerDialect implements EngineDialectAdapter {
  public readonly dialect = 'codex-app-server' as const

  private client: Nullable<CodexAppServerClient> = null
  private removeClientListener: Nullable<() => void> = null
  private output: Nullable<AsyncPushQueue<EngineStreamItem>> = null
  private terminalWaiter: Nullable<TerminalWaiter> = null
  private readonly pendingApprovals = new Map<string, PendingRpcApproval>()
  private activeThreadId: Nullable<string> = null
  private activeTurnId: Nullable<string> = null
  private activeVelarTurnSeq = 0
  private activeSignal: Nullable<AbortSignal> = null
  private seq = 0

  constructor(private readonly descriptor: EngineDescriptor) {}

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
    if (pending.legacy) {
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

  public async cancel(): Promise<void> {
    const client = this.client
    // resolver 随 turn 一起失效；原生 interrupt/传输关闭负责解除 app-server 的等待。
    this.pendingApprovals.clear()

    if (!client) {
      this.terminalWaiter?.resolve('aborted')
      return
    }
    if (!this.activeThreadId || !this.activeTurnId) {
      // turn/start 尚未回包时没有可 interrupt 的 id；关闭传输才能硬性打断挂起请求。
      this.removeClientListener?.()
      this.removeClientListener = null
      client.close()
      if (this.client === client) this.client = null
      this.terminalWaiter?.resolve('aborted')
      return
    }

    try {
      await client.request('turn/interrupt', {
        threadId: this.activeThreadId,
        turnId: this.activeTurnId,
      })
    } finally {
      this.terminalWaiter?.resolve('aborted')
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
    this.client?.close()
    this.client = null
    this.pendingApprovals.clear()
  }

  private async runTurn(
    request: EngineTurnRequest,
    output: AsyncPushQueue<EngineStreamItem>
  ): Promise<void> {
    this.output = output
    this.activeSignal = request.signal
    this.activeVelarTurnSeq = request.turnSeq
    const onAbort = () => {
      void this.cancel()
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      const client = await this.ensureClient()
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

      await this.applyThreadGoal(client, threadId, request)

      const terminal = this.createTerminalWaiter()
      const turn = turnFromResult(
        await client.request('turn/start', {
          threadId,
          input: [{ type: 'text', text: request.prompt, text_elements: [] }],
          cwd: request.workspaceRoot,
          approvalPolicy,
          approvalsReviewer: 'user',
          effort: toOptional(request.overrides.reasoningEffort),
          model: toOptional(request.overrides.model),
          personality: toOptional(request.overrides.personality),
          sandboxPolicy,
        })
      )
      this.activeTurnId = turn ? readString(turn, 'id') : null
      const state = await terminal
      if (state === 'failed')
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex turn 执行失败。',
          'en-US': 'The Codex turn failed.',
        })
      output.end()
    } catch (error) {
      if (request.signal.aborted) output.end()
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
    client: CodexAppServerClient,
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
      await client.request('thread/goal/set', { threadId, objective, status: 'active' })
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
    this.activeSignal = request.signal
    this.activeVelarTurnSeq = request.turnSeq
    const onAbort = () => {
      void this.cancel()
    }
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      const client = await this.ensureClient()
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

      const thread = threadFromResult(
        await client.request('thread/read', {
          threadId: request.engineSessionId,
          includeTurns: true,
        })
      )
      const turn = thread ? latestTurn(thread) : null
      if (!turn)
        throw new EngineLocalizedAppError('EXECUTION_FAILED', {
          'zh-CN': 'Codex reattach 未读到原生 turn。',
          'en-US': 'Codex reattach could not read the native turn.',
        })
      this.activeTurnId = readString(turn, 'id')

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
      request.onTerminalState(request.signal.aborted ? 'aborted' : 'failed')
      if (request.signal.aborted) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      this.clearActiveRun(output)
    }
  }

  private async ensureClient(): Promise<CodexAppServerClient> {
    if (this.client) return this.client
    const client = await CodexAppServerClient.create(this.descriptor)
    this.client = client
    this.removeClientListener = client.onEnvelope((envelope) => this.handleEnvelope(envelope))
    return client
  }

  private handleEnvelope(envelope: CodexRpcEnvelope): void {
    const method = envelope.method
    const params = asRecord(envelope.params)
    if (!method || !params) return

    if (envelope.id !== undefined && this.isApprovalMethod(method)) {
      this.handleApprovalRequest(method, envelope.id, params)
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
    if (method === 'transport/error') {
      this.terminalWaiter?.reject(
        new EngineLocalizedAppError(
          'EXECUTION_FAILED',
          {
            'zh-CN': 'Codex app-server 连接已断开。',
            'en-US': 'The Codex app-server connection dropped.',
          },
          undefined,
          params
        )
      )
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
      legacy: method === 'applyPatchApproval' || method === 'execCommandApproval',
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
        toolName: 'command_execution',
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
        toolName: 'apply_patch',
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

  private isApprovalMethod(method: string): boolean {
    return (
      method === 'item/commandExecution/requestApproval' ||
      method === 'item/fileChange/requestApproval' ||
      method === 'applyPatchApproval' ||
      method === 'execCommandApproval'
    )
  }

  private createTerminalWaiter(): Promise<'completed' | 'aborted' | 'failed'> {
    return new Promise((resolve, reject) => {
      this.terminalWaiter = { resolve, reject }
    })
  }

  private clearActiveRun(output: AsyncPushQueue<EngineStreamItem>): void {
    if (this.output === output) this.output = null
    this.terminalWaiter = null
    this.activeSignal = null
    this.activeTurnId = null
    this.activeVelarTurnSeq = 0
  }

  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }
}
