import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { isEmpty, isFalse, isPresent, optionalWhenLazy } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { Logger } from '@velaros-ai/core/logger'
import type { SystemWorkspaceFilesChangedEvent } from '@velaros-ai/core/types'
import { platformCompatibility } from '@velaros-ai/core/utils/PlatformCompatibilityHelper'
import type {
  ApplyResult,
  PreparedPatch,
  PreparedTransaction,
  RollbackResult,
  WorkspaceKernel,
} from '@velaros-ai/workspace'
import type { CommandProvider, FileFilterProvider, LoggerProvider } from '@velaros-ai/workspace'
import {
  corePlugin,
  createSecretRedactionProvider,
  createVelarosWorkspaceBridge,
  typescriptPlugin,
  validationPlugin,
} from '@velaros-ai/workspace'
import { treeSitterPlugin } from '@velaros-ai/workspace/plugins/tree-sitter'
import type { VelarosWorkspaceBridge } from '@velaros-ai/workspace/velaros'
import { installApprovalProvider } from '@velaros-ai/workspace/velaros'

import type { CodeIntelligenceService } from '../../codeIntelligence/Service'
import type { WorkspacePaths } from '../Paths'
import { projectLocalHistoryStore } from '../project/LocalHistoryStore'
import type { CommandRunner } from '../storage/commands/Runner'

import type { WorkspaceTransactionPreviewCache } from './PreviewCache'

/** AI/工具改动记录本地历史时的单文件大小上限（约 2MB），超过则跳过，保持轻量。 */
const LOCAL_HISTORY_MAX_BYTES = 2_000_000

/** 内核修订计算策略：元数据模式轻量快速，内容模式读取全文做内容哈希。 */
export type WorkspaceRevisionStrategy = 'metadata' | 'content'
type NotifyWorkspaceFilesChanged = (event: SystemWorkspaceFilesChangedEvent) => void

/**
 * 工作区内核注册表。
 *
 * 每个项目根目录对应一个工作区实例，按需创建并在进程生命周期内缓存。
 * 各供应方在创建时接线；审批和策略通过执行上下文按次注入。
 */
class WorkspaceKernelRegistry {
  private readonly bridges = new Map<string, VelarosWorkspaceBridge>()
  private readonly pending = new Map<string, Promise<VelarosWorkspaceBridge>>()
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
    private readonly shouldTrackNewFiles: () => boolean = () => true
  ) {}

  /**
   * 返回根路径对应的内核，必要时创建。
   * 同一根路径的并发调用会去重。
   */
  public async getOrCreate(rootPath: string): Promise<WorkspaceKernel> {
    const existing = this.bridges.get(rootPath)
    if (existing) return existing.workspace

    let init = this.pending.get(rootPath)
    if (!init) {
      // 必须用 finally 清理 pending：rejected promise 走 then 回调不触发，
      // 否则下次 retry 会拿到同一份失败的 promise，永远走不出错误状态。
      init = this.createBridge(rootPath)
        .then((bridge) => {
          this.bridges.set(rootPath, bridge)
          return bridge
        })
        .finally(() => {
          this.pending.delete(rootPath)
        })
      this.pending.set(rootPath, init)
    }

    return (await init).workspace
  }

  /**
   * 同步获取；如果内核尚未初始化则抛错。
   * 首次访问请始终调用异步获取方法。
   */
  public get(rootPath: string): WorkspaceKernel {
    const bridge = this.bridges.get(rootPath)
    if (!bridge) {
      throw new AppError(
        'NOT_FOUND',
        `WorkspaceKernelRegistry: kernel for "${rootPath}" not yet initialised. ` +
          `Call getOrCreate first.`,
        undefined,
        { rootPath }
      )
    }
    return bridge.workspace
  }

  /** 该根路径已经创建过内核时返回真。 */
  public has(rootPath: string): boolean {
    return this.bridges.has(rootPath)
  }

  /** 返回根路径对应的完整桥接对象，包含工作区、智能体工具和外部服务。 */
  public getBridge(rootPath: string): VelarosWorkspaceBridge | undefined {
    return this.bridges.get(rootPath)
  }

  // ---------------------------------------------------------------------------
  // 私有：内核创建
  // ---------------------------------------------------------------------------

  private async createBridge(rootPath: string): Promise<VelarosWorkspaceBridge> {
    const log = this.logger.child('kernel', { root: rootPath })
    log.info('Initialising workspace kernel', { rootPath })

    const bridge = await createVelarosWorkspaceBridge({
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
      plugins: [
        corePlugin(),
        typescriptPlugin({ syntaxValidator: true }),
        validationPlugin({
          // 校验仅跑 tsc：对 TS/JS 改动信息量最大；ESLint/Prettier 单次事务成本过高，
          // 需要时可由智能体显式通过 ws_run_command 运行。
          // tsc 仅作用于 TypeScript/TSX 等扩展，避免在无关变更（Markdown/JSON 等）上浪费。
          tsc: ['ts', 'tsx', 'mts', 'cts'],
        }),
        // 占位适配器：原生绑定提供前不执行实际操作。
        treeSitterPlugin(),
        // 真实语言服务供应方可用时再注册对应插件。
        // lspPlugin({ provider: myLspProvider })
      ],
    })

    log.info('Workspace kernel ready', { rootPath })
    installApprovalProvider(bridge.workspace)
    this.registerTransactionCacheHooks(bridge.workspace, rootPath, log)
    return bridge
  }

  /**
   * 让内核每次准备、应用或回滚后都把事务快照写入预览缓存。
   * 这样工具直链也能让界面还原差异，不再依赖领域服务的写文件路径。
   */
  private registerTransactionCacheHooks(
    kernel: WorkspaceKernel,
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
        this.captureLocalHistoryForApply(rootPath, result, log)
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
   * AI/工具（kernel applyEdit）改动后，为每个改动文件记录一份本地历史快照。
   * 与用户手打不同，这里不节流——AI 的每一步改动都留档，便于逐步回溯。
   * 用户手动保存的节流在工作台保存路径（FileOperations）单独处理。
   */
  private captureLocalHistoryForApply(rootPath: string, result: ApplyResult, log: Logger): void {
    for (const relativePath of result.changedFiles) {
      if (result.newRevisions[relativePath] === 'deleted') continue
      try {
        const absolutePath = join(rootPath, relativePath)
        if (!existsSync(absolutePath)) continue
        const stats = statSync(absolutePath)
        if (!stats.isFile() || stats.size > LOCAL_HISTORY_MAX_BYTES) continue
        projectLocalHistoryStore.capture(rootPath, relativePath, readFileSync(absolutePath, 'utf8'))
      } catch (error) {
        log.debug('记录 AI 改动本地历史失败，跳过该文件', { rootPath, path: relativePath, error })
      }
    }
  }

  private emitWorkspaceFilesChangedForApplyResult(rootPath: string, result: ApplyResult): void {
    if (!this.notifyWorkspaceFilesChanged || isEmpty(result.changedFiles)) return

    const sessionId = this.resolveCurrentSessionId()?.trim()
    this.notifyWorkspaceFilesChanged({
      kind: 'velaros.systemWorkspaceFilesChanged',
      rootPath,
      paths: result.changedFiles,
      sessionIds: sessionId ? [sessionId] : [],
      source: 'file-change-transaction',
      changedAt: Date.now(),
    })
  }

  /** 检测创建文件事务准备时尚不存在的文件。 */
  private getNewFilePaths(tx: PreparedTransaction): string[] {
    const baseSnapshotExistsByPath = new Map(
      tx.baseSnapshots.map((snapshot) => [snapshot.path, snapshot.exists])
    )
    return tx.patches
      .filter((patch) => this.isNewFilePatch(patch, baseSnapshotExistsByPath))
      .map((patch) => patch.path)
  }

  private isNewFilePatch(
    patch: PreparedPatch,
    baseSnapshotExistsByPath: ReadonlyMap<string, boolean>
  ): boolean {
    if (!isPresent(patch.oldContent)) return true

    const op = patch.metadata?.op
    if (op !== 'create_file') return false

    return isFalse(baseSnapshotExistsByPath.get(patch.path))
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

export { WorkspaceKernelRegistry }
