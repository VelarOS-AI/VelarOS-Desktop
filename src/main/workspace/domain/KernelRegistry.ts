import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import type {
  ApplyResult,
  PreparedPatch,
  PreparedTransaction,
  RollbackResult,
  WorkspaceKernel,
} from '@velaros/workspace'
import type { CommandProvider, FileFilterProvider, LoggerProvider } from '@velaros/workspace'
import {
  corePlugin,
  createSecretRedactionProvider,
  createVelarosWorkspaceBridge,
  typescriptPlugin,
  validationPlugin,
} from '@velaros/workspace'
import { treeSitterPlugin } from '@velaros/workspace/plugins/tree-sitter'
import type { VelarosWorkspaceBridge } from '@velaros/workspace/velaros'
import { installApprovalProvider } from '@velaros/workspace/velaros'

import { AppError } from '@shared/error'
import type { Logger } from '@shared/logger'

import type { CommandRunner } from '../storage/commands/Runner'
import type { WorkspacePaths } from '../storage/Paths'

import type { WorkspaceTransactionPreviewCache } from './PreviewCache'

/** 内核 revision 计算策略：'metadata' 轻量快速（默认），'content' 读全文做内容哈希。 */
export type WorkspaceRevisionStrategy = 'metadata' | 'content'

/**
 * WorkspaceKernelRegistry
 *
 * One @velaros/workspace Workspace instance per project root, lazily created
 * and cached for the process lifetime. Providers are wired at creation time;
 * approval + policy are injected per-execution via WorkspaceExecutionContext.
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
    // revision 计算策略：由 App 入口（createWorkspaceRuntime）透传，缺省走轻量 metadata。
    private readonly revisionStrategy: WorkspaceRevisionStrategy = 'metadata'
  ) {}

  /**
   * Returns the kernel for rootPath, creating it if needed.
   * Concurrent calls for the same root are deduplicated.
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
   * Synchronous get — throws if kernel has not been initialised yet.
   * Always call getOrCreate on first access.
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

  /** True if a kernel has already been created for this root. */
  public has(rootPath: string): boolean {
    return this.bridges.has(rootPath)
  }

  /** Returns the full bridge (workspace + agent tools + mcp) for a root. */
  public getBridge(rootPath: string): VelarosWorkspaceBridge | undefined {
    return this.bridges.get(rootPath)
  }

  // ---------------------------------------------------------------------------
  // Private: kernel creation
  // ---------------------------------------------------------------------------

  private async createBridge(rootPath: string): Promise<VelarosWorkspaceBridge> {
    const log = this.logger.child('kernel', { root: rootPath })
    log.info('Initialising workspace kernel', { rootPath })

    const bridge = await createVelarosWorkspaceBridge({
      root: rootPath,
      corePolicy: {
        // Desktop agents routinely rewrite entire files (create_file with overwrite).
        allowFullFileRewrite: true,
        // Relax line limits slightly for larger refactors; the approval provider
        // will prompt the user for high-risk patches regardless.
        maxChangedLinesPerFile: 500,
        maxChangedLinesPerTransaction: 2000,
        maxChangedFilesPerTransaction: 20,
        enableRipgrepSearch: true,
        ripgrepTimeoutMs: 120_000,
        // 由 App 入口透传的 revision 策略开关（默认 metadata 轻量快速）。
        revisionStrategy: this.revisionStrategy,
      },
      providers: {
        fileFilter: this.buildFileFilterProvider(),
        secretRedaction: createSecretRedactionProvider(),
        command: this.buildCommandProvider(),
        logger: this.buildLoggerProvider(log),
        // 审批与策略按每次执行通过 providers 对象注入（见 WorkspaceExecutionContext），
        // 以便携带当轮 agent 的 abortSignal 与执行 API。
      },
      plugins: [
        corePlugin(),
        typescriptPlugin({ syntaxValidator: true }),
        validationPlugin({
          // 校验仅跑 tsc：对 TS/JS 改动信息量最大；ESLint/Prettier 单次事务成本过高，
          // 需要时可由智能体显式通过 velaros_workspace_run_command 运行。
          // tsc 仅作用于 TypeScript/TSX 等扩展，避免在无关变更（Markdown/JSON 等）上浪费。
          tsc: ['ts', 'tsx', 'mts', 'cts'],
        }),
        // Placeholder adapters: no-op until native bindings are provided.
        treeSitterPlugin(),
        // lspPlugin: register when a real LSP provider is available
        // lspPlugin({ provider: myLspProvider })
      ],
    })

    log.info('Workspace kernel ready', { rootPath })
    installApprovalProvider(bridge.workspace)
    this.registerTransactionCacheHooks(bridge.workspace, rootPath)
    return bridge
  }

  /**
   * 让内核每次 prepare/apply/rollback 后都把事务快照写入预览缓存。
   * 这样工具直链（velaros_workspace_apply_edit 等）也能让 UI 还原 diff，不再依赖
   * domain service 的 writeFile 路径。
   */
  private registerTransactionCacheHooks(kernel: WorkspaceKernel, rootPath: string): void {
    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterPrepareEdit',
      event: 'AfterPrepareEdit',
      run: (ctx) => {
        const tx = ctx.data as PreparedTransaction | undefined
        if (!tx?.transactionId) {
          return
        }
        this.txPreviewCache.recordPrepared(rootPath, tx)
        const newFiles = this.getNewFilePaths(tx)
        if (!newFiles.isEmpty) {
          this.newFilesByTransactionId.set(tx.transactionId, newFiles)
        }
      },
    })

    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterApplyEdit',
      event: 'AfterApplyEdit',
      run: async (ctx) => {
        const result = ctx.data as ApplyResult | undefined
        if (!result?.transactionId) {
          return
        }
        this.txPreviewCache.markApplied(result.transactionId)
        const newFiles = this.newFilesByTransactionId.get(result.transactionId) ?? []
        this.newFilesByTransactionId.delete(result.transactionId)
        if (!newFiles.isEmpty) {
          await this.trackNewFiles(rootPath, newFiles)
        }
      },
    })

    kernel.registerHook({
      id: 'velaros.txPreviewCache.afterRollback',
      event: 'AfterRollback',
      run: (ctx) => {
        const result = ctx.data as RollbackResult | undefined
        if (!result?.transactionId) {
          return
        }
        this.txPreviewCache.markRolledBack(result.transactionId)
        this.newFilesByTransactionId.delete(result.transactionId)
      },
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
    if (!isPresent(patch.oldContent)) {
      return true
    }

    const op = patch.metadata?.op
    if (op !== 'create_file') {
      return false
    }

    return isFalse(baseSnapshotExistsByPath.get(patch.path))
  }

  // ---------------------------------------------------------------------------
  // Private: provider builders
  // ---------------------------------------------------------------------------

  /** Delegate path visibility checks to the existing WorkspacePaths rules. */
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

  /** Wrap CommandRunner so workspace validators can run shell commands. */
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
