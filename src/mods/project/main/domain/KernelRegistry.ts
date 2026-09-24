import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { isEmpty, optionalWhenLazy } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { Logger } from '@velaros-ai/core/logger'
import type {
  ApplyEditInput,
  ApplyResult,
  PreparedTransaction,
  ProjectKernel,
  RollbackInput,
  RollbackResult,
} from '@velaros-ai/project'
import type { CommandProvider, FileFilterProvider, LoggerProvider } from '@velaros-ai/project'
import { createSecretRedactionProvider, typescriptPlugin } from '@velaros-ai/project'
import type { ProjectSpace } from '@velaros-ai/project/composition'
import { createProjectSpace, installProjectApprovalProvider } from '@velaros-ai/project/composition'

import type { DesktopProjectFilesChangedEvent } from '@velaros/ipc'

import type { CodeIntelligenceService } from '../code/Service'
import type { WorkspacePaths } from '../Paths'
import type {
  WorkspaceAgentFileWriteReport,
  WorkspaceRunAttribution,
} from '../snapshot/WorkspaceRunAttribution'
import type { CommandRunner } from '../storage/commands/Runner'

import { createsMissingFile, type WorkspaceTransactionPreviewCache } from './PreviewCache'

/** 内核修订计算策略：元数据模式轻量快速，内容模式读取全文做内容哈希。 */
export type WorkspaceRevisionStrategy = 'metadata' | 'content'
type NotifyWorkspaceFilesChanged = (event: DesktopProjectFilesChangedEvent) => void

/**
 * 工作区内核注册表。
 *
 * 每个项目根目录对应一个工作区实例，按需创建并在进程生命周期内缓存。
 * 各供应方在创建时接线；审批和策略通过执行上下文按次注入。
 */
class ProjectKernelRegistry {
  private readonly spaces = new Map<string, ProjectSpace>()
  private readonly pending = new Map<string, Promise<ProjectSpace>>()
  private readonly newFilesByTransactionId = new Map<string, string[]>()

  constructor(
    private readonly workspacePaths: WorkspacePaths,
    private readonly commandRunner: CommandRunner,
    private readonly logger: Logger,
    private readonly txPreviewCache: WorkspaceTransactionPreviewCache,
    private readonly trackNewFiles: (rootPath: string, paths: readonly string[]) => Promise<void>,
    // 修订计算策略：由应用入口透传，缺省走轻量元数据模式。
    private readonly revisionStrategy: WorkspaceRevisionStrategy = 'metadata',
    private readonly codeIntelligenceService?: CodeIntelligenceService,
    private readonly resolveCurrentSessionId: () => Nullable<string> = () => null,
    private readonly notifyWorkspaceFilesChanged?: NotifyWorkspaceFilesChanged,
    private readonly shouldTrackNewFiles: () => boolean = () => true,
    /** 每轮改动的归属账本：内核替 Agent 写的文件经它记成这一轮 Agent 的改动。缺省不上报（探针、测试）。 */
    private readonly runAttribution?: WorkspaceRunAttribution
  ) {}

  /**
   * 返回根路径对应的内核，必要时创建。
   * 同一根路径的并发调用会去重。
   */
  public async getOrCreate(rootPath: string): Promise<ProjectKernel> {
    const existing = this.spaces.get(rootPath)
    if (existing) return existing.kernel

    let init = this.pending.get(rootPath)
    if (!init) {
      // 必须用 finally 清理 pending：rejected promise 走 then 回调不触发，
      // 否则下次 retry 会拿到同一份失败的 promise，永远走不出错误状态。
      init = this.createSpace(rootPath)
        .then((space) => {
          this.spaces.set(rootPath, space)
          return space
        })
        .finally(() => {
          this.pending.delete(rootPath)
        })
      this.pending.set(rootPath, init)
    }

    return (await init).kernel
  }

  /**
   * 同步获取；如果内核尚未初始化则抛错。
   * 首次访问请始终调用异步获取方法。
   */
  public get(rootPath: string): ProjectKernel {
    const space = this.spaces.get(rootPath)
    if (!space) {
      throw new AppError(
        'NOT_FOUND',
        `ProjectKernelRegistry: kernel for "${rootPath}" not yet initialised. ` +
          `Call getOrCreate first.`,
        undefined,
        { rootPath }
      )
    }
    return space.kernel
  }

  /** 该根路径已经创建过内核时返回真。 */
  public has(rootPath: string): boolean {
    return this.spaces.has(rootPath)
  }

  /** 返回根路径对应的 Project 能力组合。 */
  public getSpace(rootPath: string): ProjectSpace | undefined {
    return this.spaces.get(rootPath)
  }

  // ---------------------------------------------------------------------------
  // 私有：内核创建
  // ---------------------------------------------------------------------------

  private async createSpace(rootPath: string): Promise<ProjectSpace> {
    const log = this.logger.child('kernel', { root: rootPath })
    log.info('Initialising workspace kernel', { rootPath })

    const space = await createProjectSpace({
      root: rootPath,
      corePolicy: {
        // 桌面智能体经常整文件重写，例如创建文件并覆盖。
        allowFullFileRewrite: true,
        // 为较大重构略微放宽行数限制；高风险补丁仍会由审批供应方提示用户。
        maxChangedLinesPerFile: 500,
        maxChangedLinesPerTransaction: 2000,
        maxChangedFilesPerTransaction: 20,
        enableRipgrepSearch: true,
        ripgrepTimeoutMs: 120_000,
        // 由应用入口透传的修订策略开关，默认元数据模式轻量快速。
        revisionStrategy: this.revisionStrategy,
      },
      providers: {
        fileFilter: this.buildFileFilterProvider(),
        secretRedaction: createSecretRedactionProvider(),
        command: this.buildCommandProvider(),
        logger: this.buildLoggerProvider(log),
        codeIntelligence: this.codeIntelligenceService,
        // 审批与策略按每次执行通过 providers 对象注入（见 WorkspaceExecutionContext），
        // 以便携带当轮 agent 的 abortSignal 与执行 API。
      },
      plugins: [typescriptPlugin({ syntaxValidator: true })],
    })

    log.info('Workspace kernel ready', { rootPath })
    installProjectApprovalProvider(space.kernel)
    this.registerTransactionCacheHooks(space.kernel, rootPath, log)
    this.registerRunAttributionHooks(space.kernel, rootPath, log)
    return space
  }

  /**
   * 让内核每次准备、应用或回滚后都把事务快照写入预览缓存。
   * 这样工具直链也能让界面还原差异，不再依赖领域服务的写文件路径。
   */
  private registerTransactionCacheHooks(
    kernel: ProjectKernel,
    rootPath: string,
    log: Logger
  ): void {
    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterPrepareEdit',
      event: 'AfterPrepareEdit',
      run: (ctx) => {
        const tx = ctx.data as PreparedTransaction | undefined
        if (!tx?.transactionId) return
        const sessionId = this.resolveCurrentSessionId()?.trim()
        if (sessionId) {
          this.txPreviewCache.recordPrepared(rootPath, tx, sessionId)
        } else {
          log.debug('transaction preview cache skipped without session context', {
            rootPath,
            transactionId: tx.transactionId,
          })
        }
        const newFiles = this.getNewFilePaths(tx)
        if (!isEmpty(newFiles) && this.shouldTrackNewFiles()) {
          this.newFilesByTransactionId.set(tx.transactionId, newFiles)
        }
      },
    })

    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterApplyEdit',
      event: 'AfterApplyEdit',
      run: async (ctx) => {
        const result = ctx.data as ApplyResult | undefined
        if (!result?.transactionId) return
        this.txPreviewCache.markApplied(result.transactionId)
        const newFiles = this.newFilesByTransactionId.get(result.transactionId) ?? []
        this.newFilesByTransactionId.delete(result.transactionId)
        if (!isEmpty(newFiles)) {
          await this.trackNewFiles(rootPath, newFiles)
        }
        this.emitWorkspaceFilesChangedForApplyResult(rootPath, result)
      },
    })

    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterRollback',
      event: 'AfterRollback',
      run: (ctx) => {
        const result = ctx.data as RollbackResult | undefined
        if (!result?.transactionId) return
        this.txPreviewCache.markRolledBack(result.transactionId)
        this.newFilesByTransactionId.delete(result.transactionId)
      },
    })
  }

  /**
   * 内核每次替 Agent 写文件（应用、回滚事务）的起止报给改动归属账本：开写前交出打算写的路径（账本先看一眼
   * 它们这一轮里有没有被 AI 之外改过），写完交出实际改过的路径与内核 rebase 过的路径（准备之后被别人
   * 改过的文件）。用户在界面上撤销 / 恢复一处改动走同一个内核，但在用户操作的调用链里，不算 Agent 的。
   * 钩子抛错会中止写入，所以这里只记日志、从不外抛。
   */
  private registerRunAttributionHooks(kernel: ProjectKernel, rootPath: string, log: Logger): void {
    const attribution = this.runAttribution
    if (!attribution) return
    const finishes = new Map<string, (report: WorkspaceAgentFileWriteReport) => void>()

    const begin = async (transactionId: string): Promise<void> => {
      // 同一事务上一次没写成（校验、审批、写盘失败不会有「写完」钩子）：那扇时间窗就此关上。
      finishes.get(transactionId)?.({ changedPaths: [] })
      finishes.delete(transactionId)
      const sessionId = this.resolveCurrentSessionId()?.trim()
      if (!sessionId || attribution.isUserMutation()) return
      try {
        const plannedPaths = kernel.getTransaction(transactionId)?.changedFiles ?? []
        finishes.set(
          transactionId,
          await attribution
            .activityFor({ projectRoot: rootPath, sessionId })
            .beginFileWrite(plannedPaths)
        )
      } catch (error) {
        log.warn('run attribution skipped for a kernel write', {
          transactionId,
          error: String(error),
        })
      }
    }
    const finish = (transactionId: string, report: WorkspaceAgentFileWriteReport): void => {
      const done = finishes.get(transactionId)
      finishes.delete(transactionId)
      done?.(report)
    }

    kernel.registerHook({
      id: 'velaros.runAttribution.beforeApplyEdit',
      event: 'BeforeApplyEdit',
      run: async (ctx) => {
        const input = ctx.data as ApplyEditInput | undefined
        if (input?.transactionId) await begin(input.transactionId)
      },
    })
    kernel.registerHook({
      id: 'velaros.runAttribution.afterApplyEdit',
      event: 'AfterApplyEdit',
      run: (ctx) => {
        const result = ctx.data as ApplyResult | undefined
        if (!result?.transactionId) return
        finish(result.transactionId, {
          changedPaths: result.changedFiles,
          concurrentlyChangedPaths: result.rebasedFiles ?? [],
        })
      },
    })
    kernel.registerHook({
      id: 'velaros.runAttribution.beforeRollback',
      event: 'BeforeRollback',
      run: async (ctx) => {
        const input = ctx.data as RollbackInput | undefined
        if (input?.transactionId) await begin(input.transactionId)
      },
    })
    kernel.registerHook({
      id: 'velaros.runAttribution.afterRollback',
      event: 'AfterRollback',
      run: (ctx) => {
        const result = ctx.data as RollbackResult | undefined
        if (result?.transactionId)
          finish(result.transactionId, { changedPaths: result.changedFiles })
      },
    })
  }

  private emitWorkspaceFilesChangedForApplyResult(rootPath: string, result: ApplyResult): void {
    if (!this.notifyWorkspaceFilesChanged || isEmpty(result.changedFiles)) return

    const sessionId = this.resolveCurrentSessionId()?.trim()
    this.notifyWorkspaceFilesChanged({
      kind: 'velaros.projectFilesChanged',
      rootPath,
      paths: result.changedFiles,
      sessionIds: sessionId ? [sessionId] : [],
      source: 'file-change-transaction',
      changedAt: Date.now(),
    })
  }

  /** 检测事务在写入前不存在的路径上新建的文件；同一文件的首尾相接补丁只算一次。 */
  private getNewFilePaths(tx: PreparedTransaction): string[] {
    return [...new Set(tx.patches.filter(createsMissingFile).map((patch) => patch.path))]
  }

  // ---------------------------------------------------------------------------
  // 私有：供应方构造器
  // ---------------------------------------------------------------------------

  /** 将路径可见性检查委托给既有工作区路径规则。 */
  private buildFileFilterProvider(): FileFilterProvider {
    const pathHelper = this.workspacePaths
    return {
      shouldInclude({ path }) {
        try {
          pathHelper.assertPathIsModelVisible(path)
          return true
        } catch {
          // arch-guard:silent-catch-ok 模型可见性过滤的预期拒绝，调用方用 false 表达跳过。
          return false
        }
      },
    }
  }

  /** 包装命令运行器，让工作区校验器可以执行命令。 */
  private buildCommandProvider(): CommandProvider {
    const runner = this.commandRunner
    return {
      async run(input) {
        const cmd = [
          input.command,
          ...(input.args ?? []).map((arg) => platformCompatibility.quoteShellArg(arg)),
        ].join(' ')
        const result = await runner.runCommand(cmd, {
          cwd: input.cwd,
          timeoutMs: input.timeoutMs,
          stdin: input.stdin,
          env: input.env,
        })
        const toolRequirements = optionalWhenLazy(result.systemToolSuggestion, () => {
          const suggestion = result.systemToolSuggestion!
          return [
            {
              kind: 'missing-command' as const,
              command: suggestion.command,
              reason: suggestion.reason,
              sourceCommand: cmd,
            },
          ]
        })
        return {
          exitCode: result.exitCode ?? 1,
          stdout: result.stdout,
          stderr: result.stderr,
          durationMs: result.durationMs,
          timedOut: result.timedOut,
          truncated: result.truncated,
          toolRequirements,
        }
      },
    }
  }

  private buildLoggerProvider(log: Logger): LoggerProvider {
    return {
      debug: (msg, data) => log.debug(msg, data),
      info: (msg, data) => log.info(msg, data),
      warn: (msg, data) => log.warn(msg, data),
      error: (msg, data) => log.error(msg, data),
    }
  }
}

export { ProjectKernelRegistry }
