import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { homedir, release } from 'node:os'

import { systemToolEnvironmentStore } from '@main/kernel/commands/ToolEnv'
import { isEmpty, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type SystemEnvironmentCommandAvailability,
  type SystemEnvironmentInspection,
  type SystemShellEnvironmentRefreshResult,
  type SystemToolInstallRequest,
  type SystemToolInstallResult,
  type SystemToolInstallSuggestion,
  type SystemToolPromptHint,
} from '@velaros-ai/system'
import { resolveSystemCommand, type ResolvedSystemShell } from '@velaros-ai/system/execution'

import type { ShellEnvironmentApi } from '@velaros-ai/velaros/shell'
import type { SystemCommands } from '../storage/commands/Runner'

/**
 * 系统环境分析器。
 *
 * 负责 shell 环境刷新、工具可用性探测、自动安装建议，以及返回当前 OS/shell/workspace/command 概览。
 */
class EnvironmentAnalyzer {
  constructor(
    private readonly shellEnvironment: ShellEnvironmentApi,
    private readonly systemCommands: SystemCommands
  ) {}

  /** 刷新 shell 环境缓存，并返回 shell 路径和变量数量。 */
  public async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    await this.shellEnvironment.refresh()
    const shell = await this.shellEnvironment.resolveShell()
    return {
      shell: shell.shellPath,
      variableCount: Object.keys(shell.env).length,
      refreshedAt: Date.now(),
      revision: String(this.shellEnvironment.getRevision()),
      runtime: this.toShellStatus(shell),
    }
  }

  /**
   * 获取可用系统工具的 prompt hints。
   *
   * 会先检查内置工具命令是否存在于 PATH，再交给 ToolEnvironment 记录状态和生成提示。
   */
  public async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    const shell = await this.shellEnvironment.resolveShell()
    const availability = await this.inspectCommands(
      systemToolEnvironmentStore.getKnownCommands(),
      shell
    )
    return [
      {
        toolId: 'execution-shell',
        label: shell.name,
        commands: [shell.kind],
        availableCommand: shell.kind,
        path: shell.shellPath,
        prompt: `本轮实际命令环境为 ${shell.name} (${shell.shellPath})，请使用对应语法。${shell.recommendation?.message ?? ''}`,
      },
      ...systemToolEnvironmentStore.getPromptHints(availability),
    ]
  }

  /** 主动为某个缺失工具命令生成安装建议。 */
  public createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'project' | 'system'
  }): Nullable<SystemToolInstallSuggestion> {
    return systemToolEnvironmentStore.createSuggestionForCommand(input)
  }

  /**
   * 执行系统工具安装。
   *
   * 安装命令执行后会刷新 shell 环境，并重新探测该工具是否已经可用。
   */
  public async installSystemTool(
    request: SystemToolInstallRequest
  ): Promise<SystemToolInstallResult> {
    const suggestion = systemToolEnvironmentStore.getSuggestionById(request.suggestionId)
    if (!suggestion) {
      throw new AppError('VALIDATION', `未知的系统工具安装建议：${request.suggestionId}`)
    }

    if (!suggestion.installCommand) {
      throw new AppError('PLATFORM', `当前平台暂没有 ${suggestion.label} 的自动安装命令。`)
    }

    const commandResult = await this.systemCommands.runCommand(
      suggestion.installCommand,
      {
        timeoutMs: 600_000,
        maxOutputChars: 12_000,
      },
      false
    )

    // 安装后必须刷新 shellEnv，否则 PATH 缓存可能还看不到新命令。
    await this.refreshShellEnvironment()
    const shell = await this.shellEnvironment.resolveShell()
    const definition = systemToolEnvironmentStore.findDefinitionByCommand(suggestion.command)
    const checked = await this.inspectCommands(definition?.commands ?? [suggestion.command], shell)
    const availability = toNullable(checked.find((entry) => entry.available) ?? checked[0])
    const installed = !!availability?.available

    if (installed && availability) {
      systemToolEnvironmentStore.recordInstalled(
        suggestion.toolId,
        availability.name,
        availability.path
      )
    } else {
      systemToolEnvironmentStore.recordAvailability(
        suggestion.toolId,
        suggestion.command,
        false,
        null
      )
    }

    return {
      suggestion,
      installCommand: suggestion.installCommand,
      commandResult,
      installed,
      path: toNullable(availability?.path),
      message: installed
        ? `${suggestion.label} 已安装并可用。`
        : `${suggestion.label} 安装命令已执行，但当前 shell 仍未找到对应命令。`,
    }
  }

  /**
   * 检查当前系统环境。
   *
   * 返回 OS、shell PATH、系统/项目工作区以及指定命令/默认命令的可用性。
   */
  public async inspectEnvironment(
    _sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    const shell = await this.shellEnvironment.resolveShell()
    const { env: shellEnv, shellPath } = shell
    const pathEntries = this.resolvePathEntries(shellEnv)
    const commandAvailability = await this.inspectCommands(
      this.resolveInspectableCommands(commands),
      shell
    )

    const availableToolIds = new Set(
      commandAvailability
        .filter((entry) => entry.available)
        .map((entry) => systemToolEnvironmentStore.findDefinitionByCommand(entry.name)?.id)
        .filter((toolId): toolId is string => !!toolId)
    )
    // 把检查结果写回工具状态；同一工具有任意命令可用时，不再把其他别名标为缺失。
    commandAvailability.forEach((entry) => {
      const definition = systemToolEnvironmentStore.findDefinitionByCommand(entry.name)
      if (definition && (entry.available || !availableToolIds.has(definition.id))) {
        systemToolEnvironmentStore.recordAvailability(
          definition.id,
          entry.name,
          entry.available,
          entry.path
        )
      }
    })

    return {
      os: {
        platform: platformCompatibility.getPlatform(),
        arch: process.arch,
        release: release(),
        homeDir: homedir(),
      },
      shell: {
        ...this.toShellStatus(shell),
        path: shellPath,
        variableCount: Object.keys(shellEnv).length,
        pathEntries,
        revision: String(this.shellEnvironment.getRevision()),
      },
      commands: commandAvailability,
    }
  }

  /** 合并当前进程环境和登录 shell 环境，解析 PATH 条目。 */
  private resolvePathEntries(shellEnv: NodeJS.ProcessEnv): string[] {
    return platformCompatibility.getPathEntries({
      ...process.env,
      ...shellEnv,
      PATH: shellEnv.PATH ?? shellEnv.Path ?? process.env.PATH,
    })
  }

  private toShellStatus(shell: ResolvedSystemShell) {
    return {
      kind: shell.kind,
      name: shell.name,
      shellPath: shell.shellPath,
      args: [...shell.args],
      readiness: shell.readiness,
      version: shell.version,
      recommendation: shell.recommendation,
    }
  }

  /** 每批最多四个探测，避免工具清单引发瞬时进程风暴。 */
  private async inspectCommands(
    names: string[],
    shell: ResolvedSystemShell
  ): Promise<SystemEnvironmentCommandAvailability[]> {
    const results: SystemEnvironmentCommandAvailability[] = []
    for (let offset = 0; offset < names.length; offset += 4) {
      results.push(
        ...(await Promise.all(
          names.slice(offset, offset + 4).map(async (name) => {
            for (const candidate of this.getCommandLookupCandidates(name)) {
              const result = await resolveSystemCommand(candidate, shell)
              if (result.available) return { ...result, name }
            }
            return { name, available: false, path: null }
          })
        ))
      )
    }
    return results
  }

  /** 没有显式传 commands 时，使用平台默认的一组常见命令。 */
  private resolveInspectableCommands(commands?: string[]): string[] {
    const normalizedCommands = (commands ?? [])
      .map((commandName) => commandName.trim())
      .filter(Boolean)

    if (!isEmpty(normalizedCommands)) return [...new Set(normalizedCommands)]

    return platformCompatibility.getDefaultInspectableCommands()
  }

  /** 为 python/pip 这类命令补充常见别名。 */
  private getCommandLookupCandidates(commandName: string): string[] {
    switch (commandName) {
      case 'pip':
        return ['pip', 'pip3']
      case 'python':
        return ['python', 'python3']
      default:
        return [commandName]
    }
  }
}

export { EnvironmentAnalyzer }
