/**
 * 域：单条引擎会话的**进程生命周期持有者**——探针、起 turn、审批转发、中止、重连。
 *
 * ## 分工（跨层接缝，越界会红在哪）
 *  - **driver 管进程与就绪度**：装没装、登没登、起不起得来、什么时候该杀。
 *  - **dialect 管协议**：引擎事件怎么变成 `AgentEvent` 子集。driver 不解释方言载荷。
 *  - **service 管会话**：互斥、WAL、审批路由。driver 不认识 Velar 的会话账本。
 * 把 WAL 或互斥写进 driver，多宿主时就会出现「两个 surface 各持一个 driver 各写一份账」。
 *
 * 探针、真实产流、审批、中止与 reattach 都经方言适配器；driver 只持有同一条会话的
 * CLI/SDK 进程生命周期。Claude Code 现有稳定的 `auth status`，因此探针可区分未登录与就绪。
 */
import type { CliRunner } from '@main/platform/domain/types/CliTypes'
import { cliService } from '@main/platform/bootstrap/assembly/Services'
import { AppError } from '@velaros-ai/core/error'
import { toNullable } from '@velaros-ai/core'

import { createEngineDialectAdapter } from './dialects'
import { EngineLocalizedAppError } from './engineLocalizedText'
import type {
  CliProbeResult,
  EngineApprovalVerdict,
  EngineDescriptor,
  EngineDialectAdapter,
  EngineModelCatalog,
  EnginePendingInput,
  EngineProbeReport,
  EngineReattachRequest,
  EngineSetupGuidance,
  EngineSetupStepDeclaration,
  EngineStreamItem,
  EngineTurnRequest,
} from './types'

/**
 * 代跑登录命令的硬超时：浏览器那一跳等的是人，不是进程。十分钟没授权完就当放弃，
 * 免得一个挂着的子进程一直占着。
 */
const EngineLoginTimeoutMs = 600_000

/**
 * 把声明的 setup 步骤投影成引导信封：按当前平台过滤命令，去掉平台标注。
 *
 * 安装与鉴权引导只保留在 `descriptor.setup` 这一处，并以多语文案直通就绪卡。
 */
function toSetupGuidance(
  action: EngineSetupGuidance['action'],
  step: EngineSetupStepDeclaration
): EngineSetupGuidance {
  return {
    action,
    title: step.title,
    description: step.description,
    commands: step.commands
      .filter((command) => !command.platforms || command.platforms.includes(process.platform))
      .map((command) => ({ label: command.label, command: command.command })),
    documentationUrl: step.documentationUrl,
    nextSteps: [...step.nextSteps],
  }
}

/** 探针状态 → 该给哪一步引导。ready/available 无需引导（判据见文件头）。 */
function resolveGuidance(
  descriptor: EngineDescriptor,
  probe: CliProbeResult
): Nullable<EngineSetupGuidance> {
  if (probe.status === 'missing' || probe.status === 'error')
    return toSetupGuidance('install', descriptor.setup.install)
  if (probe.status === 'unauthenticated') return toSetupGuidance('auth', descriptor.setup.auth)
  return null
}

/** 单条引擎会话的 driver。一条会话一个实例，禁复用。 */
export class EngineDriver {
  private dialectInstance: Nullable<EngineDialectAdapter> = null

  constructor(
    public readonly descriptor: EngineDescriptor,
    private readonly runner: CliRunner = (request) => cliService.run(request)
  ) {}

  public get engineId(): EngineDescriptor['id'] {
    return this.descriptor.id
  }

  /** 懒建方言适配器：探针路径不需要它，装没装都能先探。 */
  private get dialect(): EngineDialectAdapter {
    if (!this.dialectInstance) this.dialectInstance = createEngineDialectAdapter(this.descriptor)
    return this.dialectInstance
  }

  /**
   * 探测引擎的安装与鉴权就绪度，并附上该状态下的自救引导。
   *
   * 纯组合：引擎统一使用 missing/error/available/unauthenticated/ready 这一套探针状态。
   */
  public async probe(signal?: AbortSignal): Promise<EngineProbeReport> {
    const probe = await this.probeCli(signal)
    return {
      engineId: this.descriptor.id,
      engineName: this.descriptor.name,
      executable: this.descriptor.connector.executable,
      status: probe.status,
      ready: probe.status === 'ready',
      versionOutput: toNullable(probe.versionOutput),
      error: toNullable(probe.error),
      guidance: resolveGuidance(this.descriptor, probe),
    }
  }

  private async probeCli(signal?: AbortSignal): Promise<CliProbeResult> {
    const connector = this.descriptor.connector
    const base = { targetId: connector.id, executable: connector.executable }
    const version = await this.probeCommand(connector.probe?.versionArgs ?? ['--version'], signal)
    if (!version.ok) return {
      ...base, available: false, authStatus: 'unknown',
      status: version.missing ? 'missing' : 'error', versionOutput: version.output, error: version.error,
    }
    if (!connector.probe?.authArgs) return {
      ...base, available: true, authStatus: 'unknown', status: 'available', versionOutput: version.output,
    }
    const auth = await this.probeCommand(connector.probe.authArgs, signal)
    return {
      ...base, available: true, authStatus: auth.ok ? 'authenticated' : 'unauthenticated',
      status: auth.ok ? 'ready' : 'unauthenticated', versionOutput: version.output,
      authOutput: auth.output, error: auth.error,
    }
  }

  private async probeCommand(args: readonly string[], signal?: AbortSignal): Promise<{
    ok: boolean; missing?: boolean; output?: string; error?: string
  }> {
    const connector = this.descriptor.connector
    try {
      const result = await this.runner({
        targetId: connector.id, executable: connector.executable, args,
        cwd: connector.defaultCwd, env: connector.defaultEnv,
        timeoutMs: connector.probe?.timeoutMs ?? 10_000, signal,
      })
      const output = `${result.stdout}${result.stderr}`
      const ok = result.exitCode === 0 && !result.timedOut && !result.aborted && !result.cleanupIncomplete
      return {
        ok, output,
        error: ok ? undefined : result.timedOut ? 'CLI command timed out.' : result.aborted
          ? 'CLI command was cancelled.' : result.cleanupIncomplete
            ? 'CLI process cleanup could not be confirmed.' : output || `exit code ${result.exitCode}`,
      }
    } catch (error) {
      signal?.throwIfAborted()
      return {
        ok: false,
        missing: error instanceof Error && 'code' in error && error.code === 'ENOENT',
        error: AppError.getMessage(error),
      }
    }
  }

  /**
   * 代跑一次 CLI 自己的登录命令（`connector.probe.loginArgs`），完事再探一次。
   *
   * 判决（2026-08-07）：顶栏「未登录」原来点开是一张说明卡——一屏字告诉用户去终端敲 `claude`。
   * 两家 CLI 都有一次性登录子命令，跑起来自己开浏览器走 OAuth，授权完成即退出。既然如此，
   * 界面就该**直接把它跑起来**，回来的是就绪与否，不是一段读物。
   *
   * 边界照旧：命令与旗标来自**声明**（descriptor），这里不拼字符串；凭据全程在 CLI 手里，
   * 本方法既不读 stdout 里的任何 token，也不落任何凭据文件——返回值只有一份探针报告。
   * 没声明 `loginArgs` 的引擎抛 UNAVAILABLE，由调用方回落到引导文案。
   */
  public async login(signal?: AbortSignal): Promise<EngineProbeReport> {
    const connector = this.descriptor.connector
    const loginArgs = connector.probe?.loginArgs
    if (!loginArgs?.length)
      throw new EngineLocalizedAppError('UNAVAILABLE', {
        'zh-CN': `${this.descriptor.name} 没有可由界面代跑的登录命令，请按引导在终端完成登录。`,
        'en-US': `${this.descriptor.name} has no login command VelarOS can run for you; follow the guidance in a terminal.`,
      })

    const result = await this.runner({
      targetId: connector.id,
      executable: connector.executable,
      args: loginArgs,
      // 浏览器那一跳是人在操作：超时按「人去点授权」的节奏给，不按命令行的 60s。
      timeoutMs: EngineLoginTimeoutMs,
      signal,
    })
    signal?.throwIfAborted()
    if (result.aborted) throw new DOMException('CLI login was cancelled.', 'AbortError')
    if (result.timedOut || result.cleanupIncomplete)
      throw new EngineLocalizedAppError('EXECUTION_FAILED', {
        'zh-CN': result.timedOut ? 'CLI 登录超时。' : 'CLI 登录进程尚未确认完成清理。',
        'en-US': result.timedOut ? 'CLI login timed out.' : 'CLI login process cleanup could not be confirmed.',
      })
    return this.probe(signal)
  }

  /** 起一轮。返回归一化流；WAL 与互斥由 EngineSessionService 负责，driver 只管跑。 */
  public startTurn(request: EngineTurnRequest): AsyncIterable<EngineStreamItem> {
    return this.dialect.startTurn(request)
  }

  /**
   * 问引擎自己的模型目录（含逐模型的推理档）。
   *
   * 只读探针，与 {@link probe} 同档；方言负责把「未登录 / 起不来 / 协议不给」收敛成
   * `available: false`，driver 不在这里加第二层兜底（两层兜底会把真实原因吞掉）。
   */
  public listModels(): Promise<EngineModelCatalog> {
    return this.dialect.listModels()
  }

  /** 把用户的审批结论转发回引擎。 */
  public approve(approvalId: string, verdict: EngineApprovalVerdict): Promise<void> {
    return this.dialect.approve(approvalId, verdict)
  }

  public listPendingInputs(): readonly EnginePendingInput[] {
    return this.dialect.listPendingInputs()
  }

  public provideInput(inputId: string, answer: string): Promise<void> {
    return this.dialect.provideInput(inputId, answer)
  }

  /** 中止当前轮。中止后仍须由调用方走完终态帧（协调器不变量三）。 */
  public cancel(): Promise<void> {
    return this.dialect.cancel()
  }

  public close(): Promise<void> {
    return this.dialect.close()
  }

  /**
   * 崩溃/重启后接回一轮：凭 WAL 里的 `engineSessionId` 走引擎原生 resume 补收或补拉结果。
   * 方言按 `lastEventSeq` / 已投递文本游标去重，避免 renderer 重放已展示的 delta。
   */
  public reattach(input: EngineReattachRequest): AsyncIterable<EngineStreamItem> {
    return this.dialect.reattach(input)
  }
}
