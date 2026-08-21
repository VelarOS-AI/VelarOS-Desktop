import type {
  CliProbeResult,
  CliRunner,
} from '@main/ports/cli'
import { probeCliConnector, runCliCommand } from '@main/ports/cli'
import type {
  CliConnectorCatalog,
  CliConnectorInstallState,
  CliConnectorRecord,
  CliConnectorSetupStep,
} from '@velaros-ai/cli'
import { isEmpty, isPresent, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { DEFAULT_CLI_CONNECTORS } from '../builtins'
import type {
  CliConnectorDefinition,
  CliConnectorSetupDeclaration,
} from '../contracts'
import { buildCliConnectorTools } from '../tools/CliConnectorTools'

import { runInstallShellCommand } from './InstallRunner'
import { type CliConnectorClient, CliConnectorRegistry } from './Registry'

const log = Log.tag('CliConnectorService')

interface CliConnectorServiceOptions {
  registry?: CliConnectorRegistry
  runner?: CliRunner
}

/** 选出与当前平台匹配的安装命令；无平台标注的命令视为通用兜底。 */
function pickPlatformInstallCommand(definition: CliConnectorDefinition): Nullable<string> {
  const commands = definition.setup?.install?.commands ?? []
  if (isEmpty(commands)) return null

  const matched = commands.find((command) => command.platforms?.includes(process.platform))
  const generic = commands.find((command) => !command.platforms)
  return toNullable((matched ?? generic ?? commands[0])?.command)
}

/** 从 version 命令输出里抽取干净的版本号（如 2.93.0）；抽不到时退回首行文本。 */
function extractVersionLabel(versionOutput?: string): string | undefined {
  const firstLine = versionOutput?.split('\n')[0]?.trim()
  if (!firstLine) return undefined
  const matched = firstLine.match(/\d+\.\d+(?:\.\d+)?/)
  return matched ? matched[0] : firstLine
}

/** 把内部 setup 步骤映射成对渲染层暴露的线型（去掉平台标注）。 */
function toCoreSetupStep(step?: CliConnectorSetupDeclaration): CliConnectorSetupStep | undefined {
  if (!step) return undefined
  return {
    title: step.title,
    description: step.description,
    commands: step.commands?.map((command) => ({ label: command.label, command: command.command })),
    documentationUrl: step.documentationUrl,
    nextSteps: step.nextSteps ? [...step.nextSteps] : undefined,
  }
}

/**
 * 外部 CLI 连接器服务。
 *
 * 统一管理所有第三方 CLI 的注册、探测、执行客户端与工具生成。
 * v1 所有内建连接器默认可用——未安装/未鉴权时由工具执行期的探针返回引导做自愈，
 * 因此「可见」不等于「已就绪」，无需额外的启用开关也不会误触发。
 */
export class CliConnectorService {
  private readonly registry: CliConnectorRegistry
  private readonly runner: CliRunner
  /** 进行中/失败的安装态，按连接器 id 记录。 */
  private readonly installStates = new Map<string, CliConnectorInstallState>()
  /** catalog 变更订阅者（安装进度/完成态推送用）。 */
  private readonly changeListeners = new Set<() => void>()
  /** 探针结果缓存：进程级，进页面只探一次，之后复用；显式刷新才重探。 */
  private readonly probeCache = new Map<string, CliProbeResult>()
  /** 是否有一轮探测正在进行，避免并发重复探。 */
  private probing = false

  constructor(options: CliConnectorServiceOptions = {}) {
    this.registry = options.registry ?? new CliConnectorRegistry(DEFAULT_CLI_CONNECTORS)
    this.runner = options.runner ?? runCliCommand
  }

  /** 订阅 catalog 变更；返回退订函数。 */
  public subscribe(listener: () => void): () => void {
    this.changeListeners.add(listener)
    return () => this.changeListeners.delete(listener)
  }

  private emitChange(): void {
    for (const listener of this.changeListeners) listener()
  }

  /** 列出所有已注册连接器定义。 */
  public listConnectors(): CliConnectorDefinition[] {
    return this.registry.list()
  }

  public getConnector(id: string): CliConnectorDefinition {
    return this.registry.getOrThrow(id)
  }

  /** 注册一个新的连接器（供未来动态接入使用）。 */
  public register(definition: CliConnectorDefinition): void {
    this.registry.register(definition)
  }

  public createClient(id: string): CliConnectorClient {
    return this.registry.createClient(id, this.runner)
  }

  /** 探测某个连接器的安装与鉴权状态。 */
  public probe(id: string): Promise<CliProbeResult> {
    return probeCliConnector(this.registry.getOrThrow(id), this.runner)
  }

  /** 并发探测全部连接器，用于设置页/doctor 展示。 */
  public probeAll(): Promise<CliProbeResult[]> {
    return Promise.all(this.registry.list().map((definition) => this.probe(definition.id)))
  }

  /**
   * 获取连接器目录。
   *
   * 同步立即返回（基于探针缓存），不阻塞在子进程上：
   * - 首次（缓存不全）或显式 refresh 时，在后台逐个探测，每探完一个就推送一次更新；
   * - 否则直接复用缓存，进页面不再重探。
   * 因此切进设置页是秒开：先显示缓存/检测中，随后每个 CLI 探完各自刷新。
   */
  public getCatalog(options: { refresh?: boolean } = {}): CliConnectorCatalog {
    const cacheComplete = this.probeCache.size >= this.registry.list().length
    if (options.refresh || !cacheComplete) this.startProbing()
    return this.buildCatalog()
  }

  /** 基于当前探针缓存 + 安装态合成目录，纯同步、不触发探测。 */
  public buildCatalog(): CliConnectorCatalog {
    return {
      generatedAt: Date.now(),
      connectors: this.registry
        .list()
        .map((definition) => this.toRecord(definition, this.probeCache.get(definition.id))),
    }
  }

  /**
   * 后台逐个探测：每个连接器探完立即回填缓存并推送变更，不等其余完成。
   * 同一时刻只跑一轮，避免重复探测。刻意保留上一轮缓存值，刷新时不闪回「检测中」。
   */
  private startProbing(): void {
    if (this.probing) return
    this.probing = true

    const definitions = this.registry.list()
    let remaining = definitions.length
    for (const definition of definitions) {
      void this.probe(definition.id)
        .then((result) => {
          this.probeCache.set(definition.id, result)
        })
        .finally(() => {
          remaining -= 1
          if (remaining === 0) this.probing = false
          this.emitChange()
        })
    }
  }

  /**
   * 引导安装某个连接器：跑平台匹配的安装命令，全程推送安装态，完成后重探。
   *
   * 交互式登录（如 gh auth login）无法无头执行，鉴权仍走引导 + 让模型协助，不在此处理。
   */
  public async installConnector(id: string): Promise<void> {
    const definition = this.registry.getOrThrow(id)
    const command = pickPlatformInstallCommand(definition)
    if (!command || command === 'see documentationUrl') {
      this.installStates.set(id, { phase: 'failed', error: 'no-install-command-for-platform' })
      this.emitChange()
      return
    }

    this.installStates.set(id, { phase: 'installing', command })
    this.emitChange()

    try {
      const result = await runInstallShellCommand(command)
      if (result.timedOut) {
        this.installStates.set(id, { phase: 'failed', command, error: 'install-timeout' })
      } else if (result.exitCode !== 0) {
        const detail = (result.stderr || result.stdout).trim().slice(0, 400)
        this.installStates.set(id, {
          phase: 'failed',
          command,
          error: detail || `exit ${result.exitCode}`,
        })
      } else {
        // 成功：清掉安装态，重探该连接器刷新缓存里的最新 ready/unauthenticated。
        this.installStates.delete(id)
        this.probeCache.set(id, await this.probe(id))
      }
    } catch (error) {
      log.warn('引导安装失败', { id, error })
      this.installStates.set(id, {
        phase: 'failed',
        command,
        error: AppError.getMessage(error),
      })
    }

    this.emitChange()
  }

  private toRecord(
    definition: CliConnectorDefinition,
    probe?: CliProbeResult
  ): CliConnectorRecord {
    const installCommand = pickPlatformInstallCommand(definition)
    const base = {
      id: definition.id,
      name: definition.name,
      executable: definition.executable,
      toolName: definition.toolName,
      description: definition.description ?? '',
      hasAuthCheck: isPresent(definition.probe?.authArgs),
      upstreamUrl: definition.setup?.install?.documentationUrl ?? definition.setup?.auth?.documentationUrl,
      install: this.installStates.get(definition.id),
      installCommand: installCommand && installCommand !== 'see documentationUrl' ? installCommand : undefined,
      setupInstall: toCoreSetupStep(definition.setup?.install),
      setupAuth: toCoreSetupStep(definition.setup?.auth),
      capabilities: definition.capabilities ? [...definition.capabilities] : undefined,
    }

    // 尚未探测：显示「检测中」，后台探完会推送更新。
    if (!probe) return { ...base, status: 'checking', installed: false, authed: false }

    return {
      ...base,
      status: probe.status === 'available' ? 'ready' : probe.status,
      installed: probe.status !== 'missing',
      authed: probe.authStatus === 'authenticated',
      versionLabel: extractVersionLabel(probe.versionOutput),
      error: probe.error,
    }
  }

  get cliRunner(): CliRunner {
    return this.runner
  }

  /** 生成全部内建连接器的主进程工具，键为 toolName，供工具集合装配。 */
  public buildTools() {
    return buildCliConnectorTools(this.registry.list(), this.runner)
  }

  /**
   * 生成注入系统提示的一段说明：告诉 agent 有哪些结构化 CLI 工具、优先于泛化命令使用。
   * 目前未接入提示词装配，保留给后续统一注入。
   */
  public getSystemPromptSnippet(): string {
    const connectors = this.listConnectors()
    if (isEmpty(connectors)) return ''

    const lines = connectors
      .map(
        (c) =>
          `- \`${c.toolName}\`：通过 \`${c.executable}\` 调用 ${c.name}，参数以数组传入、不含可执行文件名。`
      )
      .join('\n')

    return `\n\n### 外部 CLI 连接器
用户可用以下本地 CLI 结构化工具，能满足需求时优先于泛化命令工具使用。
${lines}

工具返回 action_required 为 install 或 auth 时，请在当前对话内用返回的安装/鉴权命令与文档协助用户补齐（本地安装或登录命令先征得同意），就绪后重试原始请求，不要以「请手动安装」收尾。`
  }
}

let cliConnectorService: Nullable<CliConnectorService> = null

/** 获取进程级 CLI 连接器服务单例。 */
export function getCliConnectorService(): CliConnectorService {
  if (!cliConnectorService) cliConnectorService = new CliConnectorService()
  return cliConnectorService
}
