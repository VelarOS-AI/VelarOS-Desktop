/**
 * Codex app-server 方言：把 stdio JSON-RPC 通知与审批请求直译成 AgentEvent 子集。
 *
 * 传输相关性在 CodexAppServerClient；WAL/互斥/终态帧在 service/coordinator。
 */
import { isPlainObject, isString } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type {
  EngineApprovalKind,
  EngineApprovalVerdict,
  EngineDescriptor,
  EngineDialectAdapter,
  EnginePendingApproval,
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

function readString(record: Record<string, unknown>, key: string): Nullable<string> {
  return isString(record[key]) ? record[key] : null
}

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return isPlainObject(value) ? value : null
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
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
  return asArray(thread.turns).map(asRecord).filter(Boolean).at(-1) ?? null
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

function approvalKind(method: string): EngineApprovalKind {
  if (method.includes('fileChange') || method === 'applyPatchApproval') return 'apply-patch'
  if (method.includes('commandExecution') || method === 'execCommandApproval')
    return 'command-exec'
  return 'unknown'
}

function stableApprovalId(method: string, params: Record<string, unknown>): string {
  if (method === 'applyPatchApproval' || method === 'execCommandApproval') return `codex:${String(params.conversationId)}:${String(params.callId)}:${String(params.approvalId ?? method)}`
  return `codex:${String(params.threadId)}:${String(params.turnId)}:${String(params.itemId)}:${String(params.approvalId ?? method)}`
}

function approvalTitle(method: string, params: Record<string, unknown>): string {
  if (method.includes('fileChange') || method === 'applyPatchApproval')
    return 'Codex 请求修改工作区文件'
  const command = params.command
  if (isString(command)) return `Codex 请求执行：${command}`
  if (Array.isArray(command)) return `Codex 请求执行：${command.join(' ')}`
  return 'Codex 请求执行命令'
}

function approvalDetail(params: Record<string, unknown>): Nullable<string> {
  const reason = readString(params, 'reason')
  const cwd = readString(params, 'cwd')
  return [reason, cwd ? `工作目录：${cwd}` : null].filter(Boolean).join('\n') || null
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
      const thread = request.engineSessionId
        ? threadFromResult(
            await client.request('thread/resume', {
              threadId: request.engineSessionId,
              cwd: request.workspaceRoot,
              runtimeWorkspaceRoots: [request.workspaceRoot],
              approvalPolicy: request.sandboxProfile === 'unattended' ? 'never' : 'on-request',
              approvalsReviewer: 'user',
              sandbox: 'workspace-write',
            })
          )
        : threadFromResult(
            await client.request('thread/start', {
              cwd: request.workspaceRoot,
              runtimeWorkspaceRoots: [request.workspaceRoot],
              approvalPolicy: request.sandboxProfile === 'unattended' ? 'never' : 'on-request',
              approvalsReviewer: 'user',
              sandbox: 'workspace-write',
              ephemeral: false,
            })
          )
      const threadId = thread ? readString(thread, 'id') : null
      if (!threadId) throw new AppError('EXECUTION_FAILED', 'Codex 未返回 thread id。')
      this.activeThreadId = threadId
      await request.onEngineSessionId(threadId)

      const terminal = this.createTerminalWaiter()
      const turn = turnFromResult(
        await client.request('turn/start', {
          threadId,
          input: [{ type: 'text', text: request.prompt, text_elements: [] }],
          cwd: request.workspaceRoot,
          runtimeWorkspaceRoots: [request.workspaceRoot],
          approvalPolicy: request.sandboxProfile === 'unattended' ? 'never' : 'on-request',
          approvalsReviewer: 'user',
          sandboxPolicy: {
            type: 'workspaceWrite',
            writableRoots: [request.workspaceRoot],
            networkAccess: false,
            excludeTmpdirEnvVar: false,
            excludeSlashTmp: false,
          },
        })
      )
      this.activeTurnId = turn ? readString(turn, 'id') : null
      const state = await terminal
      if (state === 'failed') throw new AppError('EXECUTION_FAILED', 'Codex turn 执行失败。')
      output.end()
    } catch (error) {
      if (request.signal.aborted) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      this.clearActiveRun(output)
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
      await client.request('thread/resume', {
        threadId: request.engineSessionId,
        cwd: request.workspaceRoot,
        runtimeWorkspaceRoots: [request.workspaceRoot],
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
      if (!turn) throw new AppError('EXECUTION_FAILED', 'Codex reattach 未读到原生 turn。')
      this.activeTurnId = readString(turn, 'id')

      const suffix = turnText(turn).slice(request.deliveredTextChars)
      if (suffix) output.push({ seq: this.nextSeq(), type: 'text-delta', text: suffix })

      const persistedState = terminalState(turn)
      const state = persistedState ?? (await terminal)
      request.onTerminalState(state)
      if (state === 'failed') throw new AppError('EXECUTION_FAILED', 'Codex 原生 turn 已失败。')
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
    if (method === 'item/commandExecution/outputDelta' || method === 'item/fileChange/outputDelta') {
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
        new AppError('EXECUTION_FAILED', 'Codex app-server 报告 turn 错误。', undefined, {
          error: params.error,
        })
      )
      return
    }
    if (method === 'transport/error') {
      this.terminalWaiter?.reject(
        new AppError('EXECUTION_FAILED', 'Codex app-server 连接已断开。', undefined, params)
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
