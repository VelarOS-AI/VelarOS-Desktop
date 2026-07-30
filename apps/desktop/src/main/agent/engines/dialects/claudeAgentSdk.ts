/**
 * Claude Agent SDK 方言：只把 SDK 消息/审批翻译成 AgentEvent 子集。
 *
 * 进程生命周期、WAL、互斥与 chatStreamProtocol 均由上层持有；本文件不写业务状态。
 */
import {
  getSessionMessages,
  type PermissionResult,
  type Query,
  query,
  type SDKMessage,
} from '@anthropic-ai/claude-agent-sdk'
import {
  isArray,
  isPlainObject,
  isPresent,
  isString,
  stringifyPretty,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { getCliSpawnEnv } from '../../connectors/cli'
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

interface PendingPermission {
  resolve(result: PermissionResult): void
}

function approvalKind(toolName: string): EngineApprovalKind {
  if (toolName === 'Edit' || toolName === 'Write' || toolName === 'NotebookEdit')
    return 'apply-patch'
  if (toolName === 'Bash') return 'command-exec'
  return 'tool-use'
}

function stringifyDetail(value: unknown): Nullable<string> {
  try {
    const serialized = stringifyPretty(value)
    return serialized.length > 4_000 ? `${serialized.slice(0, 3_999)}…` : serialized
  } catch {
    return null
  }
}

function messageSessionId(message: SDKMessage): Nullable<string> {
  return 'session_id' in message && isString(message.session_id) ? message.session_id : null
}

function contentBlocks(message: SDKMessage): readonly unknown[] {
  if (!('message' in message) || !isPlainObject(message.message)) return []
  return isArray(message.message.content) ? message.message.content : []
}

function persistedAssistantText(messages: Awaited<ReturnType<typeof getSessionMessages>>): string {
  const lastUserIndex = messages.findLastIndex((message) => message.type === 'user')
  return messages
    .slice(lastUserIndex + 1)
    .filter((message) => message.type === 'assistant' && isPlainObject(message.message))
    .flatMap((message) => {
      const content = isPlainObject(message.message) ? message.message.content : undefined
      return isArray(content)
        ? content.flatMap((block) =>
            isPlainObject(block) && block.type === 'text' && isString(block.text)
              ? [block.text]
              : []
          )
        : []
    })
    .join('')
}

export class ClaudeAgentSdkDialect implements EngineDialectAdapter {
  public readonly dialect = 'claude-agent-sdk' as const

  private readonly pendingPermissions = new Map<string, PendingPermission>()
  private activeQuery: Nullable<Query> = null
  private activeAbortController: Nullable<AbortController> = null
  private readonly toolUseIdsByStreamBlock = new Map<string, string>()
  private seq = 0

  constructor(private readonly descriptor: EngineDescriptor) {}

  public startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem> {
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = 0
    this.toolUseIdsByStreamBlock.clear()
    void this.runQuery(request, output)
    return output
  }

  public reattach(request: EngineReattachRequest): AsyncIterable<EngineStreamItem> {
    const output = new AsyncPushQueue<EngineStreamItem>()
    this.seq = request.lastEventSeq
    void getSessionMessages(request.engineSessionId, { dir: request.workspaceRoot })
      .then((messages) => {
        const suffix = persistedAssistantText(messages).slice(request.deliveredTextChars)
        if (suffix) output.push({ seq: this.nextSeq(), type: 'text-delta', text: suffix })
        output.push({
          seq: this.nextSeq(),
          type: 'notice',
          kind: 'engine-reattach-fail-closed',
          payload: {
            engineId: this.descriptor.id,
            message: 'Claude Code 进程已中断；已补收持久化结果，请重新发送上一轮请求。',
          },
        })
        request.onTerminalState('aborted')
        output.end()
      })
      .catch((error) => {
        output.push({
          seq: this.nextSeq(),
          type: 'notice',
          kind: 'engine-reattach-fail-closed',
          payload: {
            engineId: this.descriptor.id,
            message: 'Claude Code 持久化结果无法补收；上一轮已中断，请重新发送。',
            error: AppError.from(error).message,
          },
        })
        request.onTerminalState('aborted')
        output.end()
      })
    return output
  }

  public async approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void> {
    const pending = this.pendingPermissions.get(approvalId)
    if (!pending)
      throw new AppError('NOT_FOUND', 'Claude Code 审批已失效或不属于当前进程。', undefined, {
        approvalId,
      })
    this.pendingPermissions.delete(approvalId)
    pending.resolve(
      verdict.approved
        ? { behavior: 'allow' }
        : {
            behavior: 'deny',
            message: verdict.message ?? '用户拒绝了这项操作。',
          }
    )
  }

  public async cancel(): Promise<void> {
    this.activeAbortController?.abort()
    this.activeQuery?.close()
    for (const [approvalId, pending] of this.pendingPermissions) {
      pending.resolve({
        behavior: 'deny',
        message: '运行已中止。',
      })
      this.pendingPermissions.delete(approvalId)
    }
  }

  public close(): Promise<void> {
    return this.cancel()
  }

  private async runQuery(
    request: EngineTurnRequest,
    output: AsyncPushQueue<EngineStreamItem>
  ): Promise<void> {
    const abortController = new AbortController()
    this.activeAbortController = abortController
    const onAbort = () => abortController.abort()
    request.signal.addEventListener('abort', onAbort, { once: true })

    try {
      const env = await getCliSpawnEnv()
      const sdkQuery = query({
        prompt: request.prompt,
        options: {
          abortController,
          additionalDirectories: [request.workspaceRoot],
          canUseTool: async (toolName, input, options) => {
            const approvalId = `claude:${options.requestId}:${options.toolUseID}`
            const approval: EnginePendingApproval = {
              approvalId,
              turnSeq: request.turnSeq,
              kind: approvalKind(toolName),
              title: options.title ?? options.displayName ?? `Claude Code 请求使用 ${toolName}`,
              detail: options.description ?? options.decisionReason ?? stringifyDetail(input),
              payload: {
                toolName,
                input,
                toolUseId: options.toolUseID,
                requestId: options.requestId,
                blockedPath: toNullable(options.blockedPath),
              },
              requestedAt: Date.now(),
            }
            output.push({
              seq: this.nextSeq(),
              kind: 'approval-request',
              approval,
            })
            return new Promise<PermissionResult>((resolve) => {
              this.pendingPermissions.set(approvalId, { resolve })
              const denyOnAbort = () => {
                if (!this.pendingPermissions.delete(approvalId)) return
                resolve({ behavior: 'deny', message: '运行已中止。' })
              }
              options.signal.addEventListener('abort', denyOnAbort, { once: true })
            })
          },
          cwd: request.workspaceRoot,
          env,
          includePartialMessages: true,
          pathToClaudeCodeExecutable: this.descriptor.connector.executable,
          permissionMode: request.sandboxProfile === 'unattended' ? 'dontAsk' : 'acceptEdits',
          resume: toOptional(request.engineSessionId),
          settingSources: ['user', 'project', 'local'],
        },
      })
      this.activeQuery = sdkQuery

      for await (const message of sdkQuery) {
        const sessionId = messageSessionId(message)
        if (sessionId) await request.onEngineSessionId(sessionId)
        this.translate(message, output)
      }
      output.end()
    } catch (error) {
      if (request.signal.aborted || abortController.signal.aborted) output.end()
      else output.fail(AppError.from(error))
    } finally {
      request.signal.removeEventListener('abort', onAbort)
      if (this.activeAbortController === abortController) this.activeAbortController = null
      this.activeQuery = null
    }
  }

  private translate(message: SDKMessage, output: AsyncPushQueue<EngineStreamItem>): void {
    if (message.type === 'stream_event') {
      const event = message.event
      if (event.type === 'content_block_delta') {
        if (event.delta.type === 'text_delta') {
          output.push({ seq: this.nextSeq(), type: 'text-delta', text: event.delta.text })
        } else if (event.delta.type === 'thinking_delta') {
          output.push({
            seq: this.nextSeq(),
            type: 'reasoning-delta',
            id: `${message.uuid}:thinking`,
            text: event.delta.thinking,
          })
        } else if (event.delta.type === 'input_json_delta') {
          const toolCallId =
            this.toolUseIdsByStreamBlock.get(`${message.uuid}:${event.index}`) ??
            `${message.uuid}:${event.index}`
          output.push({
            seq: this.nextSeq(),
            type: 'tool-progress',
            toolCallId,
            chunk: event.delta.partial_json,
          })
        }
      } else if (event.type === 'content_block_start' && event.content_block.type === 'tool_use') {
        this.toolUseIdsByStreamBlock.set(
          `${message.uuid}:${event.index}`,
          event.content_block.id
        )
        output.push({
          seq: this.nextSeq(),
          type: 'tool-start',
          toolCallId: event.content_block.id,
          toolName: event.content_block.name,
          args: isPlainObject(event.content_block.input) ? event.content_block.input : {},
        })
      }
      return
    }

    if (message.type === 'user') {
      for (const block of contentBlocks(message)) {
        if (!isPlainObject(block) || block.type !== 'tool_result' || !isString(block.tool_use_id))
          continue
        output.push({
          seq: this.nextSeq(),
          type: 'tool-done',
          toolCallId: block.tool_use_id,
          result: isPresent(block.content)
            ? block.content
            : toNullable(message.tool_use_result),
          error: block.is_error
            ? stringifyDetail(block.content) ?? '工具执行失败。'
            : undefined,
        })
      }
      return
    }

    if (message.type === 'assistant' && message.error) {
      throw new AppError('EXECUTION_FAILED', `Claude Code 执行失败：${message.error}`)
    }

    if (message.type === 'result') {
      if (message.subtype !== 'success')
        throw new AppError('EXECUTION_FAILED', message.errors.join('\n') || 'Claude Code 执行失败。')
      output.push({
        seq: this.nextSeq(),
        type: 'notice',
        kind: 'engine-usage',
        payload: {
          engineId: this.descriptor.id,
          durationMs: message.duration_ms,
          turns: message.num_turns,
          costUsd: message.total_cost_usd,
          usage: message.usage,
        },
      })
    }
  }

  private nextSeq(): number {
    this.seq += 1
    return this.seq
  }
}
