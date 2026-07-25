import { isObject,toNullable } from '@velaros-ai/core'
import type {
  SystemEnvironmentCommandAvailability,
  SystemToolInstallSuggestion,
  SystemToolPromptHint,
} from '@velaros-ai/core/types'
import { tokenizeShellCommand } from '@velaros-ai/core/utils/CommandParsingHelper'
import { platformCompatibility } from '@velaros-ai/core/utils/PlatformCompatibilityHelper'
import ElectronStoreImport from 'electron-store'

import { storagePathService } from '../../../storage/core/PathService'
import { Singleton } from '../../../storage/core/Singleton'

/** 一个系统工具的定义和安装提示。 */
interface SystemToolDefinition {
  id: string
  label: string
  commands: string[]
  packageName: string
  prompt: string
  installCommands: Partial<Record<NodeJS.Platform, string>>
}

/** 持久化记录某个工具最近一次检测/缺失/安装状态。 */
interface SystemToolStatusRecord {
  toolId: string
  state: 'unknown' | 'available' | 'missing' | 'installed'
  command: Nullable<string>
  path: Nullable<string>
  lastCheckedAt: Nullable<number>
  lastMissingAt: Nullable<number>
  lastInstalledAt: Nullable<number>
  updatedAt: number
}

/** electron-store 中保存的工具环境状态。 */
interface PersistedSystemToolEnvironment {
  tools?: Record<string, SystemToolStatusRecord>
}

/** 从命令执行失败结果里判断缺失工具所需的输入。 */
interface MissingToolDetectionInput {
  scope: 'workspace' | 'system'
  command: string
  stderr: string
  exitCode: Nullable<number>
}

function createLinuxInstallCommand(packages: {
  apt: string[]
  dnf: string[]
  pacman: string[]
}): string {
  return [
    `sudo apt-get install -y ${packages.apt.join(' ')}`,
    `sudo dnf install -y ${packages.dnf.join(' ')}`,
    `sudo pacman -S --needed --noconfirm ${packages.pacman.join(' ')}`,
  ].join(' || ')
}

const ElectronStoreCtor: typeof ElectronStoreImport =
  (
    ElectronStoreImport as typeof ElectronStoreImport & {
      default?: typeof ElectronStoreImport
    }
  ).default ?? ElectronStoreImport

const SystemToolDefinitions: SystemToolDefinition[] = [
  {
    id: 'homebrew',
    label: 'Homebrew',
    commands: ['brew'],
    packageName: 'homebrew',
    prompt:
      'macOS 上安装缺失开发工具时优先使用 brew；如果 brew 不存在，需要先引导用户安装 Homebrew。',
    installCommands: {},
  },
  {
    id: 'winget',
    label: 'Windows Package Manager (winget)',
    commands: ['winget'],
    packageName: 'winget',
    prompt: 'Windows 上安装缺失开发工具时优先使用 winget；如果不可用，再考虑其他包管理器。',
    installCommands: {},
  },
  {
    id: 'chocolatey',
    label: 'Chocolatey',
    commands: ['choco'],
    packageName: 'chocolatey',
    prompt: 'Windows 上 winget 不可用但 choco 存在时，可以使用 Chocolatey 安装开发工具。',
    installCommands: {},
  },
  {
    id: 'scoop',
    label: 'Scoop',
    commands: ['scoop'],
    packageName: 'scoop',
    prompt: 'Windows 上 winget/choco 不可用但 scoop 存在时，可以使用 Scoop 安装开发工具。',
    installCommands: {},
  },
  {
    id: 'apt',
    label: 'APT',
    commands: ['apt', 'apt-get'],
    packageName: 'apt',
    prompt: 'Linux 上 apt/apt-get 可用时，可以使用 Debian/Ubuntu 软件源安装缺失开发工具。',
    installCommands: {},
  },
  {
    id: 'dnf',
    label: 'DNF',
    commands: ['dnf'],
    packageName: 'dnf',
    prompt: 'Linux 上 dnf 可用时，可以使用 Fedora/RHEL 系软件源安装缺失开发工具。',
    installCommands: {},
  },
  {
    id: 'pacman',
    label: 'Pacman',
    commands: ['pacman'],
    packageName: 'pacman',
    prompt: 'Linux 上 pacman 可用时，可以使用 Arch 系软件源安装缺失开发工具。',
    installCommands: {},
  },
  {
    id: 'github-cli',
    label: 'GitHub CLI (gh)',
    commands: ['gh'],
    packageName: 'gh',
    prompt:
      'GitHub 远端认证优先使用 gh；只有 gh auth status 成功时才视为可免 SSH 配置，缺失或未登录时需要引导安装或登录。',
    installCommands: {
      darwin: 'brew install gh',
      win32: 'winget install --id GitHub.cli --exact',
      linux: createLinuxInstallCommand({
        apt: ['gh'],
        dnf: ['gh'],
        pacman: ['github-cli'],
      }),
    },
  },
  {
    id: 'ripgrep',
    label: 'ripgrep (rg)',
    commands: ['rg'],
    packageName: 'ripgrep',
    prompt: '代码和文件内容搜索优先使用 rg；需要列文件时用 rg --files，并按任务限制路径和输出量。',
    installCommands: {
      darwin: 'brew install ripgrep',
      win32: 'winget install --id BurntSushi.ripgrep.MSVC --exact',
      linux: createLinuxInstallCommand({
        apt: ['ripgrep'],
        dnf: ['ripgrep'],
        pacman: ['ripgrep'],
      }),
    },
  },
  {
    id: 'pipe-viewer',
    label: 'Pipe Viewer (pv)',
    commands: ['pv'],
    packageName: 'pv',
    prompt: '需要观察长时间管道或文件流进度时可以使用 pv；只在任务确实需要流量/进度反馈时建议安装。',
    installCommands: {
      darwin: 'brew install pv',
      linux: createLinuxInstallCommand({
        apt: ['pv'],
        dnf: ['pv'],
        pacman: ['pv'],
      }),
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
      win32: 'winget install --id Python.Python.3.13 --exact',
      linux: createLinuxInstallCommand({
        apt: ['python3'],
        dnf: ['python3'],
        pacman: ['python'],
      }),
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
      win32: 'winget install --id Git.Git --exact',
      linux: createLinuxInstallCommand({
        apt: ['git'],
        dnf: ['git'],
        pacman: ['git'],
      }),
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
      win32: 'winget install --id OpenJS.NodeJS.LTS --exact',
      linux: createLinuxInstallCommand({
        apt: ['nodejs', 'npm'],
        dnf: ['nodejs', 'npm'],
        pacman: ['nodejs', 'npm'],
      }),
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
      win32: 'winget install --id astral-sh.uv --exact',
      linux: createLinuxInstallCommand({
        apt: ['uv'],
        dnf: ['uv'],
        pacman: ['uv'],
      }),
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
      win32: 'winget install --id TheDocumentFoundation.LibreOffice --exact',
      linux: createLinuxInstallCommand({
        apt: ['libreoffice'],
        dnf: ['libreoffice'],
        pacman: ['libreoffice-fresh'],
      }),
    },
  },
  {
    id: 'tectonic',
    label: 'Tectonic LaTeX',
    commands: ['tectonic'],
    packageName: 'tectonic',
    prompt: '需要从 LaTeX 源码生成 PDF 时，优先使用 tectonic 编译；适合公式、论文和复杂排版产物。',
    installCommands: {
      darwin: 'brew install tectonic',
    },
  },
  {
    id: 'latex-distribution',
    label: 'LaTeX distribution',
    commands: ['latexmk', 'xelatex', 'pdflatex'],
    packageName: 'mactex-no-gui',
    prompt: '已有 TeX 发行版时，可以使用 latexmk/xelatex/pdflatex 将 .tex 源码编译为 PDF。',
    installCommands: {
      darwin: 'brew install --cask mactex-no-gui',
    },
  },
]

const ProbeCommandNames = new Set(['command', 'which', 'where', 'type'])

/**
 * 系统工具环境存储。
 *
 * 维护常用开发工具定义、PATH 可用性记录、prompt hint 和安装建议。
 * 当命令失败显示 command not found 时，也会尝试反推出缺失工具并生成安装提示。
 */
class ToolEnvironment extends Singleton {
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

  /** 返回内置工具定义副本。 */
  public getDefinitions(): SystemToolDefinition[] {
    return [...SystemToolDefinitions]
  }

  /** 返回所有已知命令名，用于环境探测。 */
  public getKnownCommands(): string[] {
    return [...new Set(SystemToolDefinitions.flatMap((definition) => definition.commands))]
  }

  /**
   * 根据 shell 探测结果生成 prompt hints。
   *
   * 可用工具会记录为 available；缺失工具会记录 missing，便于之后生成安装建议。
   */
  public getPromptHints(availability: SystemEnvironmentCommandAvailability[]): SystemToolPromptHint[] {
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

  /**
   * 从命令失败结果里创建工具安装建议。
   *
   * 只在 exitCode=127 或 stderr 像“command not found”时触发，避免误判普通业务错误。
   */
  public createSuggestionFromCommandResult(
    input: MissingToolDetectionInput
  ): Nullable<SystemToolInstallSuggestion> {
    const commandName = this.detectMissingCommand(input)
    if (!commandName) return null

    const definition = this.findDefinitionByCommand(commandName)
    if (!definition) return null

    this.recordAvailability(definition.id, commandName, false, null)
    return this.createSuggestion(definition, commandName, input.scope, input.command)
  }

  /** 主动为某个命令创建安装建议，例如用户点击安装某工具。 */
  public createSuggestionForCommand(input: {
    command: string
    reason: string
    scope: 'workspace' | 'system'
  }): Nullable<SystemToolInstallSuggestion> {
    const commandName = input.command.trim()
    const definition = this.findDefinitionByCommand(commandName)
    if (!definition) return null

    this.recordAvailability(definition.id, commandName, false, null)
    const suggestion = this.createSuggestion(definition, commandName, input.scope, input.reason)
    return {
      ...suggestion,
      reason: input.reason.trim() || suggestion.reason,
    }
  }

  /** 根据 suggestion id 还原安装建议。 */
  public getSuggestionById(suggestionId: string): Nullable<SystemToolInstallSuggestion> {
    const definition = SystemToolDefinitions.find(
      (candidate) => this.getSuggestionId(candidate.id) === suggestionId
    )
    if (!definition) return null

    return this.createSuggestion(definition, definition.commands[0], 'system', '')
  }

  /** 记录工具命令当前是否可用。 */
  public recordAvailability(
    toolId: string,
    command: string,
    available: boolean,
    path: Nullable<string>
  ): void {
    const now = Date.now()
    const existing = this.readRecords()[toolId]
    this.writeRecord(toolId, {
      toolId,
      state: available ? 'available' : 'missing',
      command,
      path: available ? path : null,
      lastCheckedAt: now,
      lastMissingAt: available ? ((toNullable(existing?.lastMissingAt))) : now,
      lastInstalledAt: (toNullable(existing?.lastInstalledAt)),
      updatedAt: now,
    })
  }

  /** 记录工具刚刚完成安装。 */
  public recordInstalled(toolId: string, command: string, path: Nullable<string>): void {
    const now = Date.now()
    const existing = this.readRecords()[toolId]
    this.writeRecord(toolId, {
      toolId,
      state: 'installed',
      command,
      path,
      lastCheckedAt: now,
      lastMissingAt: (toNullable(existing?.lastMissingAt)),
      lastInstalledAt: now,
      updatedAt: now,
    })
  }

  /** 根据命令名查找工具定义。 */
  public findDefinitionByCommand(commandName: string): Nullable<SystemToolDefinition> {
    const normalized = commandName.trim()
    if (!normalized) return null

    return (
      toNullable(SystemToolDefinitions.find((definition) => definition.commands.includes(normalized)))
    )
  }

  /** 获取当前平台的安装命令。 */
  public getInstallCommand(definition: SystemToolDefinition): Nullable<string> {
    return toNullable(definition.installCommands[platformCompatibility.getPlatform()])
  }

  /** 判断命令失败是否由某个已知工具缺失导致。 */
  private detectMissingCommand(input: MissingToolDetectionInput): Nullable<string> {
    if (input.exitCode !== 127 && !this.stderrMentionsMissingCommand(input.stderr)) return null

    // stderr 里明确写出的命令最可信。
    const stderrCommand = this.extractCommandFromStderr(input.stderr)
    if (stderrCommand && this.findDefinitionByCommand(stderrCommand)) return stderrCommand

    // 如果 stderr 没提命令，再从原始命令的可执行 token 中猜测。
    for (const candidate of this.extractCommandCandidates(input.command)) {
      if (this.findDefinitionByCommand(candidate)) return candidate
    }

    return null
  }

  /** 判断 stderr 是否像缺命令错误。 */
  private stderrMentionsMissingCommand(stderr: string): boolean {
    return /command not found|not found|not recognized/i.test(stderr)
  }

  /** 从常见 shell 错误文本里提取命令名。 */
  private extractCommandFromStderr(stderr: string): Nullable<string> {
    const patterns = [
      /command not found:\s*([^\s]+)/i,
      /([^\s:]+):\s*command not found/i,
      /([^\s:]+):\s*not found/i,
      /'([^']+)'\s+is not recognized/i,
    ]

    for (const pattern of patterns) {
      const match = stderr.match(pattern)
      const command = match?.[1]?.trim()
      if (command) return command
    }

    return null
  }

  /**
   * 从原始命令中提取可能的可执行命令名。
   *
   * 对 `command -v rg`、`which rg` 这类探测命令，会额外把后续非参数 token 当候选。
   */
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

  /** 找到第一个不像环境变量赋值的 token。 */
  private findFirstExecutableToken(tokens: string[]): Nullable<string> {
    for (const token of tokens) {
      if (!token || token.includes('=')) {
        continue
      }

      return token
    }

    return null
  }

  /** 根据工具定义创建安装建议对象。 */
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

  /** 安装建议 id 需要稳定，便于 UI 后续按 id 找回。 */
  private getSuggestionId(toolId: string): string {
    return `system-tool:${toolId}`
  }

  /** 读取持久化工具记录。 */
  private readRecords(): Record<string, SystemToolStatusRecord> {
    const raw = this.store.store.tools
    return raw && isObject(raw) ? raw : {}
  }

  /** 写回单个工具记录，保留其他工具状态。 */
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

const systemToolEnvironmentStore = new ToolEnvironment()

export { systemToolEnvironmentStore }
export type { ToolEnvironment as SystemToolEnvironmentStore,ToolEnvironment }
export type { SystemToolDefinition }
