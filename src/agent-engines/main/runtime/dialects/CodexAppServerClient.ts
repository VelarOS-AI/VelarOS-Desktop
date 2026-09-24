/**
 * `codex app-server` 的窄 JSONL stdio 客户端。
 *
 * 只负责进程、相关性与 request/notification 分发；事件翻译与审批语义留在方言适配器。
 */
import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

import { Log } from '@velaros-ai/core'

import { shellEnvironment } from '@main/platform/bootstrap/assembly/SharedResources'
import { currentPlatform } from '@velaros-ai/core/platform'

import { EngineLocalizedAppError } from '../engineLocalizedText'
import type { EngineDescriptor } from '../types'

export type CodexRpcId = number | string

export interface CodexRpcEnvelope {
  id?: CodexRpcId
  method?: string
  params?: unknown
  result?: unknown
  error?: unknown
}

type EnvelopeListener = (envelope: CodexRpcEnvelope) => void

/**
 * 传输已关闭：三处抛点共用一份文案（多语，第五轮 ④）。
 *
 * 这三条都会经方言的 `output.fail` 落到运行终态帧上渲染，所以它们是**用户可见文案**而不是内部
 * 诊断；成品中文在 en-US 界面里就是那批「英文界面混中文」的一员。
 */
const log = Log.tag('CodexAppServerClient')

const ClosedText = {
  'zh-CN': 'Codex app-server 已关闭。',
  'en-US': 'The Codex app-server is closed.',
} as const

interface PendingRequest {
  resolve(value: unknown): void
  reject(error: unknown): void
}

export class CodexAppServerClient {
  private readonly pending = new Map<CodexRpcId, PendingRequest>()
  private readonly listeners = new Set<EnvelopeListener>()
  private nextId = 1
  private stderrTail = ''
  private closed = false
  private readonly processClosed: Promise<void>
  private closing: Promise<void> | null = null

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    this.processClosed = new Promise((resolve) => child.once('close', () => resolve()))
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => this.receiveLine(line))
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf-8')}`.slice(-4_000)
    })
    child.once('error', (error) => this.failAll(error))
    child.once('close', (code) => {
      this.closed = true
      this.failAll(
        new EngineLocalizedAppError(
          'EXECUTION_FAILED',
          {
            'zh-CN': `Codex app-server 已退出（code=${String(code)}）。`,
            'en-US': `The Codex app-server exited (code=${String(code)}).`,
          },
          undefined,
          { stderr: this.stderrTail }
        )
      )
    })
  }

  public static async create(
    descriptor: EngineDescriptor,
    signal?: AbortSignal
  ): Promise<CodexAppServerClient> {
    signal?.throwIfAborted()
    const env = await shellEnvironment.getEnvironment(signal)
    signal?.throwIfAborted()
    const child = spawn(descriptor.connector.executable, [...descriptor.invocation.dialectArgs], {
      detached: currentPlatform.shouldUseDetachedProcessGroup(),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const client = new CodexAppServerClient(child)
    // 初始化尚未返回时方言还没有 client；取消在这里关闭传输，避免晚到的连接继续启动 turn。
    const onAbort = () => { void client.close().catch((error) => log.warn('Codex process close failed', { error })) }
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      await client.request('initialize', {
        clientInfo: {
          name: 'velaros-desktop',
          title: 'VelarOS Desktop',
          version: '0.1.24',
        },
        capabilities: {
          experimentalApi: true,
          requestAttestation: false,
        },
      })
      signal?.throwIfAborted()
      client.notify('initialized')
      return client
    } catch (error) {
      await client.close()
      throw error
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  public onEnvelope(listener: EnvelopeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new EngineLocalizedAppError('EXECUTION_FAILED', ClosedText))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.write({ method, id, params })
    })
  }

  public notify(method: string, params?: unknown): void {
    this.write(params === undefined ? { method } : { method, params })
  }

  public respond(id: CodexRpcId, result: unknown): void {
    this.write({ id, result })
  }

  public close(): Promise<void> {
    if (this.closing) return this.closing
    if (this.closed) return this.processClosed
    this.closed = true
    this.failAll(new EngineLocalizedAppError('EXECUTION_ABORTED', ClosedText))
    this.closing = (async () => {
      await this.terminateProcessTree()
      await this.processClosed
    })()
    return this.closing
  }

  /** 结束 app-server 及其子进程：POSIX 下它在独立进程组里，Windows 用 taskkill 结束进程树。 */
  private async terminateProcessTree(): Promise<void> {
    const pid = this.child.pid ?? 0
    if (!Number.isInteger(pid) || pid <= 0) return
    const command = currentPlatform.getProcessTreeKillCommandSpec(pid, 'SIGKILL')
    try {
      if (command) await promisify(execFile)(command.file, [...command.args])
      else process.kill(-pid, 'SIGKILL')
    } catch (error) {
      // 进程可能已经自行退出；关闭仍等待真实的退出回执
      Log.tag('CodexAppServerClient').debug('app-server 进程树终止未确认', error)
    }
  }

  private write(envelope: CodexRpcEnvelope): void {
    if (this.closed) throw new EngineLocalizedAppError('EXECUTION_FAILED', ClosedText)
    this.child.stdin.write(`${JSON.stringify(envelope)}\n`)
  }

  private receiveLine(line: string): void {
    let envelope: CodexRpcEnvelope
    try {
      envelope = JSON.parse(line) as CodexRpcEnvelope
    } catch {
      return
    }

    if (envelope.id !== undefined && envelope.method === undefined) {
      const pending = this.pending.get(envelope.id)
      if (!pending) return
      this.pending.delete(envelope.id)
      if (envelope.error !== undefined)
        pending.reject(
          new EngineLocalizedAppError(
            'EXECUTION_FAILED',
            {
              'zh-CN': 'Codex app-server 请求失败。',
              'en-US': 'The Codex app-server request failed.',
            },
            undefined,
            { error: envelope.error }
          )
        )
      else pending.resolve(envelope.result)
      return
    }

    for (const listener of this.listeners) listener(envelope)
  }

  private failAll(error: unknown): void {
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
    for (const listener of this.listeners)
      listener({ method: 'transport/error', params: { error } })
  }
}
