/**
 * `codex app-server` 的窄 JSONL stdio 客户端。
 *
 * 只负责进程、相关性与 request/notification 分发；事件翻译与审批语义留在方言适配器。
 */
import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

import { AppError } from '@velaros-ai/core/error'

import { getCliSpawnEnv } from '../../connectors/cli'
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

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => this.receiveLine(line))
    child.stderr.on('data', (chunk: Buffer) => {
      this.stderrTail = `${this.stderrTail}${chunk.toString('utf-8')}`.slice(-4_000)
    })
    child.once('error', (error) => this.failAll(error))
    child.once('close', (code) => {
      this.closed = true
      this.failAll(
        new AppError('EXECUTION_FAILED', `Codex app-server 已退出（code=${String(code)}）。`, undefined, {
          stderr: this.stderrTail,
        })
      )
    })
  }

  public static async create(descriptor: EngineDescriptor): Promise<CodexAppServerClient> {
    const env = await getCliSpawnEnv()
    const child = spawn(descriptor.connector.executable, [...descriptor.invocation.dialectArgs], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const client = new CodexAppServerClient(child)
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
      client.notify('initialized')
      return client
    } catch (error) {
      client.close()
      throw error
    }
  }

  public onEnvelope(listener: EnvelopeListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public request(method: string, params?: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new AppError('EXECUTION_FAILED', 'Codex app-server 已关闭。'))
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

  public close(): void {
    if (this.closed) return
    this.closed = true
    this.child.kill()
    this.failAll(new AppError('EXECUTION_ABORTED', 'Codex app-server 已关闭。'))
  }

  private write(envelope: CodexRpcEnvelope): void {
    if (this.closed) throw new AppError('EXECUTION_FAILED', 'Codex app-server 已关闭。')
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
          new AppError('EXECUTION_FAILED', 'Codex app-server 请求失败。', undefined, {
            error: envelope.error,
          })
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
