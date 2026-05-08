import { existsSync } from 'fs'
import { homedir, release } from 'os'
import { isAbsolute, join } from 'path'
import type {
  SystemEnvironmentCommandAvailability,
  SystemEnvironmentInspection,
  SystemShellEnvironmentRefreshResult,
  SystemToolInstallRequest,
  SystemToolInstallResult,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
} from '@shared/types'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { ShellEnvironmentService } from '../../storage/core/ShellEnvironmentService'
import type { SystemCommandRunner } from '../../storage/system/SystemCommandRunner'
import { systemToolEnvironmentStore } from '../../storage/system/SystemToolEnvironmentStore'
import type { WorkspaceRootService } from '../workspace'

/**
 * 系统环境分析器。
 *
 * 负责 shell 环境刷新、工具可用性探测、自动安装建议，以及返回当前 OS/shell/workspace/command 概览。
 */
class SystemEnvironmentAnalyzer {
  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly shellEnvironmentService: ShellEnvironmentService,
    private readonly systemCommandRunner: SystemCommandRunner
  ) {}

  /** 刷新 shell 环境缓存，并返回 shell 路径和变量数量。 */
  async refreshShellEnvironment(): Promise<SystemShellEnvironmentRefreshResult> {
    const shellEnv = await this.shellEnvironmentService.refreshShellEnv()
    return {
      shell: this.shellEnvironmentService.getShellPath(shellEnv),
      variableCount: Object.keys(shellEnv).length,
      refreshedAt: Date.now(),
    }
  }

  /**
   * 获取可用系统工具的 prompt hints。
   *
   * 会先检查内置工具命令是否存在于 PATH，再交给 SystemToolEnvironmentStore 记录状态和生成提示。
   */
  async getSystemToolPromptHints(): Promise<SystemToolPromptHint[]> {
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const pathEntries = this.resolvePathEntries(shellEnv)
    const availability = systemToolEnvironmentStore
      .getKnownCommands()
      .map((commandName) => this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT))

    return systemToolEnvironmentStore.getPromptHints(availability)
  }

  /** 主动为某个缺失工具命令生成安装建议。 */
  createSystemToolInstallSuggestion(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): SystemToolInstallSuggestion | null {
    return systemToolEnvironmentStore.createSuggestionForCommand(input)
  }

  /**
   * 执行系统工具安装。
   *
   * 安装命令执行后会刷新 shell 环境，并重新探测该工具是否已经可用。
   */
  async installSystemTool(request: SystemToolInstallRequest): Promise<SystemToolInstallResult> {
    const suggestion = systemToolEnvironmentStore.getSuggestionById(request.suggestionId)
    if (!suggestion) {
      throw new AppError('VALIDATION', `未知的系统工具安装建议：${request.suggestionId}`)
    }

    if (!suggestion.installCommand) {
      throw new AppError('PLATFORM', `当前平台暂没有 ${suggestion.label} 的自动安装命令。`)
    }

    const commandResult = await this.systemCommandRunner.runCommand(
      suggestion.installCommand,
      {
        timeoutMs: 600_000,
        maxOutputChars: 12_000,
      },
      false
    )

    // 安装后必须刷新 shellEnv，否则 PATH 缓存可能还看不到新命令。
    await this.refreshShellEnvironment()
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const pathEntries = this.resolvePathEntries(shellEnv)
    const definition = systemToolEnvironmentStore.findDefinitionByCommand(suggestion.command)
    const availability = definition
      ? (definition.commands
          .map((commandName) => this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT))
          .find((entry) => entry.available) ?? null)
      : this.inspectCommand(suggestion.command, pathEntries, shellEnv.PATHEXT)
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
      path: availability?.path ?? null,
      message: installed
        ? `${suggestion.label} 已安装并可用。`
        : `${suggestion.label} 安装命令已执行，但当前 shell 仍未找到对应命令。`,
    }
  }

  /**
   * 检查当前系统环境。
   *
   * 返回 OS、shell PATH、session 工作区以及指定命令/默认命令的可用性。
   */
  async inspectEnvironment(
    sessionId: string,
    commands?: string[]
  ): Promise<SystemEnvironmentInspection> {
    const shellEnv = await this.shellEnvironmentService.getShellEnv()
    const shellPath = this.shellEnvironmentService.getShellPath(shellEnv)
    const pathEntries = this.resolvePathEntries(shellEnv)
    const commandTargets = this.resolveInspectableCommands(commands)
    const roots = this.workspaceRootService.listRoots(sessionId)
    const configuredRoots = roots.filter((root) => root.source === 'user')
    const activeRoot = this.workspaceRootService.getActiveRootPath(sessionId)
    const sessionRoot = this.workspaceRootService.getSessionRootPath(sessionId)
    const commandAvailability = commandTargets.map((commandName) =>
      this.inspectCommand(commandName, pathEntries, shellEnv.PATHEXT)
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
        path: shellPath,
        variableCount: Object.keys(shellEnv).length,
        pathEntries,
      },
      workspace: {
        sessionRoot,
        activeRoot,
        configuredRoots,
        activeConfiguredRoot:
          activeRoot && configuredRoots.some((root) => root.path === activeRoot)
            ? activeRoot
            : null,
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

  /** 检查单个命令是否能在 PATH 中找到。 */
  private inspectCommand(
    commandName: string,
    pathEntries: string[],
    pathExtValue?: string
  ): SystemEnvironmentCommandAvailability {
    const resolvedPath = this.findCommandPath(
      this.getCommandLookupCandidates(commandName),
      pathEntries,
      pathExtValue
    )
    return {
      name: commandName,
      available: !!resolvedPath,
      path: resolvedPath,
    }
  }

  /** 在 PATH 条目中查找命令，Windows 会考虑 PATHEXT 候选扩展。 */
  private findCommandPath(
    commandNames: string[],
    pathEntries: string[],
    pathExtValue?: string
  ): string | null {
    for (const commandName of commandNames) {
      if (isAbsolute(commandName) && existsSync(commandName)) {
        return commandName
      }

      const candidates = platformCompatibility.buildExecutableCandidates(commandName, {
        PATHEXT: pathExtValue,
      })

      for (const entry of pathEntries) {
        for (const candidate of candidates) {
          const fullPath = join(entry, candidate)
          if (existsSync(fullPath)) {
            return fullPath
          }
        }
      }
    }

    return null
  }

  /** 没有显式传 commands 时，使用平台默认的一组常见命令。 */
  private resolveInspectableCommands(commands?: string[]): string[] {
    const normalizedCommands = (commands ?? [])
      .map((commandName) => commandName.trim())
      .filter(Boolean)

    if (normalizedCommands.length) {
      return [...new Set(normalizedCommands)]
    }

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

export { SystemEnvironmentAnalyzer }
