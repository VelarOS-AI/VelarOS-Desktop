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
import { toNullable } from '@velaros-ai/core'

import { type CliProbeResult, type CliRunner, probeCliConnector, runCliCommand } from '../connectors/cli'

import { createEngineDialectAdapter } from './dialects'
import type {
  EngineApprovalVerdict,
  EngineDescriptor,
  EngineDialectAdapter,
  EngineModelCatalog,
  EngineProbeReport,
  EngineReattachRequest,
  EngineSetupGuidance,
  EngineSetupStepDeclaration,
  EngineStreamItem,
  EngineTurnRequest,
} from './types'

/**
 * 把声明的 setup 步骤投影成引导信封：按当前平台过滤命令，去掉平台标注。
 *
 * 读的是 `descriptor.setup`（多语）而**不是** `connector.setup`——后者已从
 * `EngineConnectorDefinition` 结构性删除（判据见 types.ts）：CLI 连接器那一份引导是给 agent 看的
 * 成品单语字符串，这一份直通就绪卡，必须每种语言一份。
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
    private readonly runner: CliRunner = runCliCommand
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
   * 纯组合：探针语义与 `connectors/cli` 逐字一致（missing/error/available/unauthenticated/ready），
   * 引擎侧不另立一套状态词——两套词表一定会漂。
   */
  public async probe(): Promise<EngineProbeReport> {
    const probe = await probeCliConnector(this.descriptor.connector, this.runner)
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
