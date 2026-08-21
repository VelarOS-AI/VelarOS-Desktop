import type {
  CliCommandResult,
  CliRunner,
} from '@main/ports/cli'
import { runCliCommand } from '@main/ports/cli'
import { toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { CliConnectorDefinition } from '../contracts'

function assertValidDefinition(definition: CliConnectorDefinition): void {
  if (!definition.id.trim()) throw new AppError('VALIDATION', 'CLI 连接器 id 不能为空。')
  if (!definition.name.trim()) {
    throw new AppError('VALIDATION', `CLI 连接器 name 不能为空：${definition.id}`)
  }
  if (!definition.executable.trim()) {
    throw new AppError('VALIDATION', `CLI 连接器 executable 不能为空：${definition.id}`)
  }
  if (!definition.toolName.trim()) {
    throw new AppError('VALIDATION', `CLI 连接器 toolName 不能为空：${definition.id}`)
  }
}

/** 单个连接器的执行客户端：把 defaultArgs/defaultEnv 折进每次调用。 */
export class CliConnectorClient {
  constructor(
    readonly definition: CliConnectorDefinition,
    private readonly runner: CliRunner = runCliCommand
  ) {}

  public run(
    args: readonly string[] = [],
    options: {
      cwd?: string
      env?: Record<string, string | undefined>
      input?: string
      timeoutMs?: number
      signal?: AbortSignal
    } = {}
  ): Promise<CliCommandResult> {
    return this.runner({
      connectorId: this.definition.id,
      executable: this.definition.executable,
      args: [...(this.definition.defaultArgs ?? []), ...args],
      cwd: options.cwd ?? this.definition.defaultCwd,
      env: { ...(this.definition.defaultEnv ?? {}), ...(options.env ?? {}) },
      input: options.input,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    })
  }
}

/** CLI 连接器注册表：按 id 存放定义，是所有外部 CLI 的唯一事实来源。 */
export class CliConnectorRegistry {
  private readonly definitions = new Map<string, CliConnectorDefinition>()

  constructor(definitions: readonly CliConnectorDefinition[] = []) {
    for (const definition of definitions) this.register(definition)
  }

  public register(definition: CliConnectorDefinition): void {
    assertValidDefinition(definition)
    if (this.definitions.has(definition.id)) {
      throw new AppError('VALIDATION', `CLI 连接器重复注册：${definition.id}`)
    }
    this.definitions.set(definition.id, definition)
  }

  public get(id: string): Nullable<CliConnectorDefinition> {
    return toNullable(this.definitions.get(id))
  }

  public getOrThrow(id: string): CliConnectorDefinition {
    const definition = this.get(id)
    if (!definition) throw new AppError('VALIDATION', `CLI 连接器未注册：${id}`)
    return definition
  }

  public list(): CliConnectorDefinition[] {
    return [...this.definitions.values()]
  }

  public createClient(id: string, runner: CliRunner = runCliCommand): CliConnectorClient {
    return new CliConnectorClient(this.getOrThrow(id), runner)
  }
}
