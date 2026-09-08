import { userFacingError } from '@shared/errors/UserFacingError'
/**
 * 域：按 sessionId 服务的**引擎会话唯一 owner**——driver 实例注册表、per-session 互斥、
 * WAL 编排、审批路由、reattach 入口。
 *
 * ## 为什么必须只有一个 owner（判决，不是偏好）
 * engine 会话会被多个 surface 消费（engine 空间 / workbench）。判决是：
 * **一条引擎会话只有这里的一个 driver 实例、一把互斥、一条流；surface 只做视图与增强，禁自起
 * driver**。每个 surface 自己起一个，就等于以三倍规模复刻「双执行路漂移」——两条流各写各的
 * WAL，审批卡点了没反应，中止杀不干净。
 *
 * ## 一轮的时序（顺序要求：谁必须早于谁）
 * ```
 * 取互斥 → 分配 turnSeq → **写 WAL(running)** → driver.startTurn → 逐条 yield
 *        → 终态写 WAL(completed|aborted) → 放互斥
 * ```
 * WAL 必须写在 startTurn **之前**：写在后面，崩在中间就留下一轮谁也不知道存在的半孤儿。
 * 终态与放互斥在 `finally` 里，因为「中止/失败也要走完终态」是协调器不变量。
 *
 * driver / dialect 的真实产流、审批与 reattach 均从这里进入；这里仍只持有会话级编排，
 * 不解释 Claude / Codex 方言载荷。
 */
import { isPresent, Log, toNullable } from '@velaros-ai/core'
import {
  EngineRunUnconfirmedError,
  EngineStopUnconfirmedError,
  isEngineRunUnconfirmedError,
} from './EngineStopConfirmation'

import { AppError } from '@velaros-ai/core/error'

import { EngineDriver } from './EngineDriver'
import { EngineLocalizedAppError } from './engineLocalizedText'
import { type EngineSessionLedger, getEngineSessionLedger } from './EngineSessionLedger'
import { getEnginePluginRuntimeDescriptor } from './pluginRuntimeDescriptor'
import type {
  EngineApprovalVerdict,
  EngineId,
  EnginePendingApproval,
  EnginePendingInput,
  EngineProbeReport,
  EngineSandboxProfileId,
  EngineStreamItem,
  EngineTurnOverrides,
  EngineTurnState,
  EngineTurnWalRecord,
} from './types'

const log = Log.tag('EngineSessionService')
const CheckpointEveryEvents = 32
const CheckpointEveryMs = 500

/** 一次发送对应的一次 run 请求。prompt 已由上游拼好（chips / 记忆召回是纯文本前缀）。 */
export interface EngineSessionRunRequest {
  velarSessionId: string
  engineId: EngineId
  prompt: string
  /** 会话绑定的项目根；沙箱档以它为写边界。 */
  workspaceRoot: string
  /** 省略按 `default` 档（工作区内自动、区外拦）。 */
  sandboxProfile?: EngineSandboxProfileId
  /**
   * 输入区控件产生的本轮覆盖项（模型 / 推理档 / 语气 / 目标模式）。
   *
   * 会话层**只搬运不解释**：翻译成方言参数是各 dialect 的事（既有判决「方言只做翻译」的反面
   * 同样成立——会话层不许出现 `permissionMode` / `effort` 这种方言词）。
   */
  overrides?: EngineTurnOverrides
  signal: AbortSignal
}

export class EngineSessionService {
  /** velarSessionId → driver。一条会话一个实例，绑定后不换引擎。 */
  private readonly drivers = new Map<string, EngineDriver>()
  /** 正在跑的会话集合 = per-session 互斥（一次发送一次 run）。 */
  private readonly runningSessions = new Set<string>()

  constructor(
    private readonly ledger: EngineSessionLedger = getEngineSessionLedger(),
    private readonly createDriver: (engineId: EngineId) => EngineDriver = (engineId) =>
      new EngineDriver(getEnginePluginRuntimeDescriptor(engineId))
  ) {}

  /** 探测某引擎的就绪度。不需要会话，设置页与探针引导卡都走它。 */
  public probe(engineId: EngineId): Promise<EngineProbeReport> {
    return new EngineDriver(getEnginePluginRuntimeDescriptor(engineId)).probe()
  }

  /**
   * 代跑 CLI 自己的登录命令，回来的是一份新探针报告（判据见 `EngineDriver.login`）。
   *
   * 与 {@link probe} 一样用**一次性 driver**：登录不属于任何一条会话，不该占用会话 driver 表
   * ——那张表的 key 是 Velar 会话 id，登录跟会话没关系。
   */
  public login(engineId: EngineId): Promise<EngineProbeReport> {
    return new EngineDriver(getEnginePluginRuntimeDescriptor(engineId)).login()
  }

  /** 该会话当前是否有一轮在跑（surface 据此禁用发送，不要自己数状态）。 */
  public isRunning(velarSessionId: string): boolean {
    return this.runningSessions.has(velarSessionId)
  }

  public listRunningSessionIds(): string[] {
    return [...this.runningSessions]
  }

  public listSessionIds(): string[] {
    return [...this.drivers.keys()]
  }

  public listSessionIdsByEngine(engineId: EngineId): string[] {
    return [...this.drivers.entries()]
      .filter(([, driver]) => driver.engineId === engineId)
      .map(([sessionId]) => sessionId)
  }

  public async getLatestTurn(velarSessionId: string): Promise<Nullable<EngineTurnWalRecord>> {
    return toNullable((await this.ledger.listTurns(velarSessionId)).at(-1))
  }

  /**
   * 恢复前置事务：先把 running 判成 orphaned，再清掉旧进程 resolver 对应的审批。
   *
   * 协调器会在查询确认卡前 await 本方法，因而“旧卡还在、原生协议尚未重发”的窗口不会漏给 UI。
   */
  public async prepareReattach(velarSessionId: string): Promise<Nullable<EngineTurnWalRecord>> {
    await this.ledger.markRunningTurnsOrphaned(velarSessionId)
    const turns = await this.ledger.listTurns(velarSessionId)
    const record = turns.filter((turn) => turn.state === 'orphaned').at(-1)
    if (!record) return null
    await this.ledger.updateTurn(velarSessionId, record.turnSeq, {
      pendingApprovals: [],
    })
    return record
  }

  /** 跑一轮；WAL、互斥和检查点都在会话层收口，方言只负责产流。 */
  public async *run(request: EngineSessionRunRequest): AsyncGenerator<EngineStreamItem> {
    request.signal.throwIfAborted()
    const driver = this.acquireDriver(request.velarSessionId, request.engineId)
    this.beginExclusiveRun(request.velarSessionId)

    // 终态默认 aborted：只有正常跑完才改 completed。默认值选 aborted 是失败方向安全——
    // 异常路径忘了改，账本上留下的是「这轮没跑完」，而不是假装成功。
    let settledState: EngineTurnState = 'aborted'
    let lastEventSeq = 0
    let deliveredTextChars = 0
    let lastCheckpointSeq = 0
    let lastCheckpointAt = Date.now()
    // 只有 WAL 真写进去了才需要落终态。用显式开关而不是 `turnSeq > 0` 判断：
    // 分配到序号但 appendTurnStart 失败时，账本上根本没有这条记录，去补终态只会报 NOT_FOUND。
    let openedTurnSeq: Nullable<number> = null

    // 整段包在 try 里（而不是只包流循环）：WAL 前奏本身也会抛（重复 turnSeq、盘写不进去），
    // 抛在 try 外面就会把互斥永久留在手里，这条会话之后再也发不出消息。
    try {
      if ((await this.ledger.listUnfinishedTurns(request.velarSessionId)).length > 0)
        throw userFacingError('CONFLICT', '上一轮原生执行尚未确认结束，请先恢复会话。', {
          key: 'errors.taskLifecycle.recoveryRequired',
        })
      const turnSeq = await this.ledger.nextTurnSeq(request.velarSessionId)
      request.signal.throwIfAborted()
      const engineSessionId = await this.resolveResumeHandle(request.velarSessionId)
      request.signal.throwIfAborted()

      await this.ledger.appendTurnStart({
        velarSessionId: request.velarSessionId,
        engineId: request.engineId,
        engineSessionId,
        turnSeq,
        lastEventSeq: 0,
        deliveredTextChars: 0,
        pendingApprovals: [],
        startedAt: Date.now(),
        state: 'running',
      })
      openedTurnSeq = turnSeq
      let persistedEngineSessionId = engineSessionId

      // WAL 等待期间也可取消；已落盘的轮由 finally 收敛，原生引擎不得再启动。
      request.signal.throwIfAborted()
      for await (const item of driver.startTurn({
        velarSessionId: request.velarSessionId,
        turnSeq,
        engineSessionId,
        prompt: request.prompt,
        workspaceRoot: request.workspaceRoot,
        sandboxProfile: request.sandboxProfile ?? 'default',
        overrides: request.overrides ?? {},
        signal: request.signal,
        onEngineSessionId: async (reportedSessionId) => {
          if (reportedSessionId === persistedEngineSessionId) return
          await this.ledger.updateTurn(request.velarSessionId, turnSeq, {
            engineSessionId: reportedSessionId,
          })
          persistedEngineSessionId = reportedSessionId
        },
      })) {
        if ('kind' in item && item.kind === 'approval-request' && 'approval' in item) {
          await this.ledger.addPendingApproval(request.velarSessionId, item.approval)
        }
        lastEventSeq = item.seq
        if ('type' in item && item.type === 'text-delta') deliveredTextChars += item.text.length
        if (
          lastEventSeq - lastCheckpointSeq >= CheckpointEveryEvents ||
          Date.now() - lastCheckpointAt >= CheckpointEveryMs
        ) {
          await this.ledger.updateTurn(request.velarSessionId, turnSeq, {
            lastEventSeq,
            deliveredTextChars,
          })
          lastCheckpointSeq = lastEventSeq
          lastCheckpointAt = Date.now()
        }
        yield item
      }
      settledState = request.signal.aborted ? 'aborted' : 'completed'
    } catch (error) {
      settledState = isEngineRunUnconfirmedError(error)
        ? 'orphaned'
        : request.signal.aborted || AppError.from(error).code === 'EXECUTION_ABORTED'
          ? 'aborted'
          : 'failed'
      throw error
    } finally {
      if (isPresent(openedTurnSeq))
        await this.settleTurn(
          request.velarSessionId,
          openedTurnSeq,
          settledState,
          lastEventSeq,
          deliveredTextChars
        )
      this.endExclusiveRun(request.velarSessionId)
    }
  }

  /**
   * 把用户的审批结论送回引擎。
   *
   * **先转发、后销账**是刻意的顺序：两者之间崩溃，最坏情况是重启后确认卡重建、用户多批一次
   * （引擎侧对已处理的 id 会当未知请求丢掉）；反过来先销账再转发，崩在中间就是一轮永远等下去。
   */
  public async approve(
    velarSessionId: string,
    turnSeq: number,
    approvalId: string,
    verdict: EngineApprovalVerdict
  ): Promise<void> {
    const driver = this.drivers.get(velarSessionId)
    if (!driver)
      throw new AppError('NOT_FOUND', '引擎会话没有活跃 driver，无法转发审批。', undefined, {
        velarSessionId,
        approvalId,
      })

    await driver.approve(approvalId, verdict)
    await this.ledger.resolvePendingApproval(velarSessionId, turnSeq, approvalId)
  }

  public listPendingInputs(velarSessionId: string): readonly EnginePendingInput[] {
    return this.drivers.get(velarSessionId)?.listPendingInputs() ?? []
  }

  public async provideInput(velarSessionId: string, answer: string): Promise<void> {
    const driver = this.drivers.get(velarSessionId)
    if (!driver)
      throw new AppError('NOT_FOUND', '引擎会话没有活跃 driver，无法回传输入。', undefined, {
        velarSessionId,
      })
    const pending = driver.listPendingInputs()
    if (pending.length !== 1)
      throw new AppError(
        'CONFLICT',
        pending.length === 0
          ? '该引擎会话没有等待回答的问题。'
          : '该引擎会话同时有多个问题，拒绝猜测回答目标。',
        undefined,
        { velarSessionId, pendingCount: pending.length }
      )
    await driver.provideInput(pending[0]!.inputId, answer)
  }

  /** 只有原生 driver 确认终态边界后，取消请求才成功返回。 */
  public async cancel(velarSessionId: string): Promise<void> {
    const driver = this.drivers.get(velarSessionId)
    if (driver) {
      await driver.cancel()
      // 活跃 run/reattach 负责最终落账，保留真实的完成或中止结果。
      if (this.isRunning(velarSessionId)) return
    }
    const unfinished = await this.ledger.listUnfinishedTurns(velarSessionId)
    for (const turn of unfinished)
      await this.ledger.updateTurn(velarSessionId, turn.turnSeq, {
        state: turn.engineSessionId ? 'orphaned' : 'aborted',
        pendingApprovals: [],
      })
    if (unfinished.some((turn) => !!turn.engineSessionId)) throw new EngineStopUnconfirmedError()
  }

  /**
   * 重启后接回一轮。
   * `markRunningTurnsOrphaned` → 原生 resume / fail-closed 补收 → 终态写 WAL。
   * 判 orphaned 必须最先做，理由见 WAL 文件头不变量三。
   */
  public async *reattach(input: {
    velarSessionId: string
    workspaceRoot: string
    signal: AbortSignal
  }): AsyncGenerator<EngineStreamItem> {
    input.signal.throwIfAborted()
    const record = await this.prepareReattach(input.velarSessionId)
    if (!record) return

    if (!record.engineSessionId) {
      await this.ledger.updateTurn(input.velarSessionId, record.turnSeq, {
        state: 'aborted',
        pendingApprovals: [],
      })
      return
    }

    if (input.signal.aborted) throw new EngineStopUnconfirmedError(input.signal.reason)
    const driver = this.acquireDriver(input.velarSessionId, record.engineId)
    this.beginExclusiveRun(input.velarSessionId)
    let terminalState: EngineTurnState = record.engineId === 'claude-code' ? 'aborted' : 'orphaned'
    let confirmedTerminalState = false
    let lastEventSeq = record.lastEventSeq
    let deliveredTextChars = record.deliveredTextChars
    let lastCheckpointSeq = lastEventSeq
    let lastCheckpointAt = Date.now()

    try {
      for await (const item of driver.reattach({
        velarSessionId: input.velarSessionId,
        engineSessionId: record.engineSessionId,
        turnSeq: record.turnSeq,
        lastEventSeq: record.lastEventSeq,
        deliveredTextChars: record.deliveredTextChars,
        pendingApprovals: record.pendingApprovals,
        workspaceRoot: input.workspaceRoot,
        signal: input.signal,
        onTerminalState: (state) => {
          terminalState = state
          confirmedTerminalState = true
        },
      })) {
        if ('kind' in item && item.kind === 'approval-request' && 'approval' in item) {
          await this.ledger.addPendingApproval(input.velarSessionId, item.approval)
        }
        lastEventSeq = item.seq
        if ('type' in item && item.type === 'text-delta') deliveredTextChars += item.text.length
        if (
          lastEventSeq - lastCheckpointSeq >= CheckpointEveryEvents ||
          Date.now() - lastCheckpointAt >= CheckpointEveryMs
        ) {
          await this.ledger.updateTurn(input.velarSessionId, record.turnSeq, {
            lastEventSeq,
            deliveredTextChars,
          })
          lastCheckpointSeq = lastEventSeq
          lastCheckpointAt = Date.now()
        }
        yield item
      }
      if (record.engineId === 'codex' && !confirmedTerminalState)
        throw new EngineRunUnconfirmedError()
    } catch (error) {
      if (record.engineId === 'codex' && !confirmedTerminalState) {
        terminalState = 'orphaned'
        throw isEngineRunUnconfirmedError(error) ? error : new EngineRunUnconfirmedError(error)
      }
      if (!confirmedTerminalState)
        terminalState =
          input.signal.aborted || AppError.from(error).code === 'EXECUTION_ABORTED'
            ? 'aborted'
            : 'failed'
      throw error
    } finally {
      await this.settleTurn(
        input.velarSessionId,
        record.turnSeq,
        terminalState,
        lastEventSeq,
        deliveredTextChars
      )
      this.endExclusiveRun(input.velarSessionId)
    }
  }

  /** 重建确认卡的权威来源（重启后从 WAL 读，不从内存快照读）。 */
  public listPendingApprovals(velarSessionId: string): Promise<EnginePendingApproval[]> {
    return this.ledger.listPendingApprovals(velarSessionId)
  }

  /** 启动扫描：把这条会话上所有 `running` 记录改判 orphaned，交给 reattach 处置。 */
  public markOrphanedTurns(velarSessionId: string) {
    return this.ledger.markRunningTurnsOrphaned(velarSessionId)
  }

  /** 会话关闭/删除：丢掉 driver 实例并释放互斥。WAL 由调用方按需 `clear`。 */
  public async release(velarSessionId: string): Promise<void> {
    const driver = this.drivers.get(velarSessionId)
    try {
      if (driver) await driver.close()
    } finally {
      this.drivers.delete(velarSessionId)
      this.endExclusiveRun(velarSessionId)
    }
  }

  /** 主进程退出兜底：中止所有活跃轮并释放全部 driver。 */
  public async releaseAll(): Promise<void> {
    const sessionIds = this.listSessionIds()
    await Promise.allSettled(sessionIds.map((sessionId) => this.cancel(sessionId)))
    await Promise.allSettled(sessionIds.map((sessionId) => this.release(sessionId)))
  }

  /**
   * 取（或建）这条会话的 driver。
   *
   * 中途换引擎直接拒：一条会话的 WAL 里混两种引擎的会话句柄，reattach 会用错方言去 resume。
   * 换引擎的正确做法是新建会话。
   */
  private acquireDriver(velarSessionId: string, engineId: EngineId): EngineDriver {
    const existing = this.drivers.get(velarSessionId)
    if (existing) {
      if (existing.engineId !== engineId)
        // 多语：这一条经 `run()` 的生成器抛出，落在协调器的错误终态帧上被渲染（第五轮 ④）。
        throw new EngineLocalizedAppError(
          'INVARIANT',
          {
            'zh-CN': '同一条引擎会话不能中途更换引擎。',
            'en-US': 'An engine session cannot switch engines midway.',
          },
          undefined,
          {
            velarSessionId,
            boundEngineId: existing.engineId,
            requestedEngineId: engineId,
          }
        )
      return existing
    }

    const driver = this.createDriver(engineId)
    this.drivers.set(velarSessionId, driver)
    return driver
  }

  private beginExclusiveRun(velarSessionId: string): void {
    if (this.runningSessions.has(velarSessionId))
      throw new EngineLocalizedAppError(
        'INVARIANT',
        {
          'zh-CN': '该引擎会话已有一轮在执行（一次发送一次 run）。',
          'en-US': 'This engine session already has a turn running (one run per send).',
        },
        undefined,
        { velarSessionId }
      )
    this.runningSessions.add(velarSessionId)
  }

  private endExclusiveRun(velarSessionId: string): void {
    this.runningSessions.delete(velarSessionId)
  }

  /** 续跑句柄 = 最近一条有 engineSessionId 的 turn；没有则首轮（null）。 */
  private async resolveResumeHandle(velarSessionId: string): Promise<Nullable<string>> {
    const turns = await this.ledger.listTurns(velarSessionId)
    return toNullable(turns.findLast((turn) => !!turn.engineSessionId)?.engineSessionId)
  }

  /** 终态落账。落账失败只记不抛：`finally` 里再抛会吃掉真正的失败原因。 */
  private async settleTurn(
    velarSessionId: string,
    turnSeq: number,
    state: EngineTurnState,
    lastEventSeq: number,
    deliveredTextChars: number
  ): Promise<void> {
    try {
      await this.ledger.updateTurn(velarSessionId, turnSeq, {
        state,
        lastEventSeq,
        deliveredTextChars,
        pendingApprovals: [],
      })
    } catch (error) {
      log.warn('引擎 turn 终态落账失败，该轮在 WAL 里将停留在 running（重启后按 orphaned 处置）', {
        velarSessionId,
        turnSeq,
        state,
        error,
      })
    }
  }
}

let processService: Nullable<EngineSessionService> = null

/**
 * 进程级单例访问器：判决要求一条引擎会话只有一个 owner，多实例会把互斥与 WAL 保证一起作废。
 * 宿主 surface 必须经此拿服务，禁自己 `new`。
 */
export function getEngineSessionService(): EngineSessionService {
  if (!processService) processService = new EngineSessionService()
  return processService
}
