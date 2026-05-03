import ElectronStoreImport from 'electron-store'
import type {
  SystemEnvironmentCommandAvailability,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
} from '@shared/types'
import { tokenizeShellCommand } from '@shared/utils/CommandParsingHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { storagePathService } from '../core/PathService'
import { Singleton } from '../core/Singleton'

interface SystemToolDefinition {
  id: string
  label: string
  commands: string[]
  packageName: string
  prompt: string
  installCommands: Partial<Record<NodeJS.Platform, string>>
}

interface SystemToolStatusRecord {
  toolId: string
  state: 'unknown' | 'available' | 'missing' | 'installed'
  command: string | null
  path: string | null
  lastCheckedAt: number | null
  lastMissingAt: number | null
  lastInstalledAt: number | null
  updatedAt: number
}

interface PersistedSystemToolEnvironment {
  tools?: Record<string, SystemToolStatusRecord>
}

interface MissingToolDetectionInput {
  scope: 'workspace' | 'system'
  command: string
  stderr: string
  exitCode: number | null
}

const ElectronStoreCtor: typeof ElectronStoreImport =
  (
    ElectronStoreImport as typeof ElectronStoreImport & {
      default?: typeof ElectronStoreImport
    }
  ).default ?? ElectronStoreImport

const SystemToolDefinitions: SystemToolDefinition[] = [
  {
    id: 'ripgrep',
    label: 'ripgrep (rg)',
    commands: ['rg'],
    packageName: 'ripgrep',
    prompt:
      '代码和文件内容搜索优先使用 rg；需要列文件时用 rg --files，并按任务限制路径和输出量。',
    installCommands: {
      darwin: 'brew install ripgrep',
    },
  },
  {
    id: 'python',
    label: 'Python',
    commands: ['python3', 'python'],
    packageName: 'python',
    prompt:
      '需要一次性数据处理、格式转换或轻量脚本时可以使用 Python；优先使用可用的 python3/python 命令。',
    installCommands: {
      darwin: 'brew install python',
    },
  },
  {
    id: 'git',
    label: 'Git',
    commands: ['git'],
    packageName: 'git',
    prompt: '需要检查仓库状态、diff、日志或分支信息时可以使用 git 命令。',
    installCommands: {
      darwin: 'brew install git',
    },
  },
  {
    id: 'node',
    label: 'Node.js',
    commands: ['node'],
    packageName: 'node',
    prompt: '需要运行项目脚本、前端构建或 JS/TS 工具链时可以使用 node 运行时。',
    installCommands: {
      darwin: 'brew install node',
    },
  },
  {
    id: 'uv',
    label: 'uv',
    commands: ['uv'],
    packageName: 'uv',
    prompt: 'Python 项目存在 uv 配置或用户点名 uv 时，可以优先使用 uv 管理依赖和命令。',
    installCommands: {
      darwin: 'brew install uv',
    },
  },
  {
    id: 'libreoffice',
    label: 'LibreOffice',
    commands: ['soffice', 'libreoffice'],
    packageName: 'libreoffice',
    prompt:
      '需要将 Word/Office 文档转换为 PDF 时，可以使用 soffice/libreoffice 的 headless 转换能力。',
    installCommands: {
      darwin: 'brew install --cask libreoffice',
    },
  },
  {
    id: 'tectonic',
    label: 'Tectonic LaTeX',
    commands: ['tectonic'],
    packageName: 'tectonic',
    prompt:
      '需要从 LaTeX 源码生成 PDF 时，优先使用 tectonic 编译；适合公式、论文和复杂排版产物。',
    installCommands: {
      darwin: 'brew install tectonic',
    },
  },
  {
    id: 'latex-distribution',
    label: 'LaTeX distribution',
    commands: ['latexmk', 'xelatex', 'pdflatex'],
    packageName: 'mactex-no-gui',
    prompt:
      '已有 TeX 发行版时，可以使用 latexmk/xelatex/pdflatex 将 .tex 源码编译为 PDF。',
    installCommands: {
      darwin: 'brew install --cask mactex-no-gui',
    },
  },
]

const ProbeCommandNames = new Set(['command', 'which', 'where', 'type'])

class SystemToolEnvironmentStore extends Singleton {
  private readonly store: ElectronStoreImport<PersistedSystemToolEnvironment>

  constructor() {
    super()
    this.store = new ElectronStoreCtor<PersistedSystemToolEnvironment>({
      accessPropertiesByDotNotation: false,
      clearInvalidConfig: false,
      cwd: storagePathService.getConfigDir(),
      name: 'system-tools',
    })
  }

  getDefinitions(): SystemToolDefinition[] {
    return [...SystemToolDefinitions]
  }

  getKnownCommands(): string[] {
    return [...new Set(SystemToolDefinitions.flatMap((definition) => definition.commands))]
  }

  getPromptHints(availability: SystemEnvironmentCommandAvailability[]): SystemToolPromptHint[] {
    const byName = new Map(availability.map((entry) => [entry.name, entry]))
    const hints: SystemToolPromptHint[] = []

    for (const definition of SystemToolDefinitions) {
      const available = definition.commands
        .map((command) => byName.get(command))
        .find((entry) => entry?.available)

      if (!available) {
        continue
      }

      this.recordAvailability(definition.id, available.name, true, available.path)
      hints.push({
        toolId: definition.id,
        label: definition.label,
        commands: definition.commands,
        availableCommand: available.name,
        path: available.path,
        prompt: definition.prompt,
      })
    }

    const availableToolIds = new Set(hints.map((hint) => hint.toolId))
    availability
      .filter((entry) => !entry.available)
      .forEach((entry) => {
        const definition = this.findDefinitionByCommand(entry.name)
        if (definition && !availableToolIds.has(definition.id)) {
          this.recordAvailability(definition.id, entry.name, false, null)
        }
      })

    return hints
  }

  createSuggestionFromCommandResult(
    input: MissingToolDetectionInput
  ): SystemToolInstallSuggestion | null {
    const commandName = this.detectMissingCommand(input)
    if (!commandName) {
      return null
    }

    const definition = this.findDefinitionByCommand(commandName)
    if (!definition) {
      return null
    }

    this.recordAvailability(definition.id, commandName, false, null)
    return this.createSuggestion(definition, commandName, input.scope, input.command)
  }

  createSuggestionForCommand(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): SystemToolInstallSuggestion | null {
    const commandName = input.command.trim()
    const definition = this.findDefinitionByCommand(commandName)
    if (!definition) {
      return null
    }

    this.recordAvailability(definition.id, commandName, false, null)
    const suggestion = this.createSuggestion(definition, commandName, input.scope, input.reason)
    return {
      ...suggestion,
      reason: input.reason.trim() || suggestion.reason,
    }
  }

  getSuggestionById(suggestionId: string): SystemToolInstallSuggestion | null {
    const definition = SystemToolDefinitions.find(
      (candidate) => this.getSuggestionId(candidate.id) === suggestionId
    )
    if (!definition) {
      return null
    }

    return this.createSuggestion(definition, definition.commands[0], 'system', '')
  }

  recordAvailability(
    toolId: string,
    command: string,
    available: boolean,
    path: string | null
  ): void {
    const now = Date.now()
    const existing = this.readRecords()[toolId]
    this.writeRecord(toolId, {
      toolId,
      state: available ? 'available' : 'missing',
      command,
      path: available ? path : null,
      lastCheckedAt: now,
      lastMissingAt: available ? (existing?.lastMissingAt ?? null) : now,
      lastInstalledAt: existing?.lastInstalledAt ?? null,
      updatedAt: now,
    })
  }

  recordInstalled(toolId: string, command: string, path: string | null): void {
    const now = Date.now()
    const existing = this.readRecords()[toolId]
    this.writeRecord(toolId, {
      toolId,
      state: 'installed',
      command,
      path,
      lastCheckedAt: now,
      lastMissingAt: existing?.lastMissingAt ?? null,
      lastInstalledAt: now,
      updatedAt: now,
    })
  }

  findDefinitionByCommand(commandName: string): SystemToolDefinition | null {
    const normalized = commandName.trim()
    if (!normalized) {
      return null
    }

    return (
      SystemToolDefinitions.find((definition) => definition.commands.includes(normalized)) ?? null
    )
  }

  getInstallCommand(definition: SystemToolDefinition): string | null {
    return definition.installCommands[platformCompatibility.getPlatform()] ?? null
  }

  private detectMissingCommand(input: MissingToolDetectionInput): string | null {
    if (input.exitCode !== 127 && !this.stderrMentionsMissingCommand(input.stderr)) {
      return null
    }

    const stderrCommand = this.extractCommandFromStderr(input.stderr)
    if (stderrCommand && this.findDefinitionByCommand(stderrCommand)) {
      return stderrCommand
    }

    for (const candidate of this.extractCommandCandidates(input.command)) {
      if (this.findDefinitionByCommand(candidate)) {
        return candidate
      }
    }

    return null
  }

  private stderrMentionsMissingCommand(stderr: string): boolean {
    return /command not found|not found|not recognized/i.test(stderr)
  }

  private extractCommandFromStderr(stderr: string): string | null {
    const patterns = [
      /command not found:\s*([^\s]+)/i,
      /([^\s:]+):\s*command not found/i,
      /([^\s:]+):\s*not found/i,
      /'([^']+)'\s+is not recognized/i,
    ]

    for (const pattern of patterns) {
      const match = stderr.match(pattern)
      const command = match?.[1]?.trim()
      if (command) {
        return command
      }
    }

    return null
  }

  private extractCommandCandidates(command: string): string[] {
    const tokens = tokenizeShellCommand(command)
    const candidates: string[] = []
    const firstExecutable = this.findFirstExecutableToken(tokens)

    if (firstExecutable) {
      candidates.push(firstExecutable)
    }

    if (firstExecutable && ProbeCommandNames.has(firstExecutable)) {
      tokens.slice(1).forEach((token) => {
        if (!token.startsWith('-')) {
          candidates.push(token)
        }
      })
    }

    return [...new Set(candidates)]
  }

  private findFirstExecutableToken(tokens: string[]): string | null {
    for (const token of tokens) {
      if (!token || token.includes('=')) {
        continue
      }

      return token
    }

    return null
  }

  private createSuggestion(
    definition: SystemToolDefinition,
    commandName: string,
    scope: 'workspace' | 'system',
    triggerCommand: string
  ): SystemToolInstallSuggestion {
    const installCommand = this.getInstallCommand(definition)

    return {
      id: this.getSuggestionId(definition.id),
      toolId: definition.id,
      label: definition.label,
      command: commandName,
      packageName: definition.packageName,
      reason: `${commandName} 当前不在 shell PATH 中。`,
      installCommand,
      installAvailable: !!installCommand,
      detectedAt: Date.now(),
      triggeredBy: {
        scope,
        command: triggerCommand,
      },
    }
  }

  private getSuggestionId(toolId: string): string {
    return `system-tool:${toolId}`
  }

  private readRecords(): Record<string, SystemToolStatusRecord> {
    const raw = this.store.store.tools
    return raw && typeof raw === 'object' ? raw : {}
  }

  private writeRecord(toolId: string, record: SystemToolStatusRecord): void {
    this.store.store = {
      ...this.store.store,
      tools: {
        ...this.readRecords(),
        [toolId]: record,
      },
    }
  }
}

const systemToolEnvironmentStore = new SystemToolEnvironmentStore()

export { systemToolEnvironmentStore }
export type { SystemToolDefinition }
