import {
  createVelarosWorkspaceBridge,
  corePlugin,
  typescriptPlugin,
  validationPlugin,
  createSecretRedactionProvider,
} from '@velaros/workspace'
import { treeSitterPlugin } from '@velaros/workspace/plugins/tree-sitter'
import type { VelarosWorkspaceBridge } from '@velaros/workspace/velaros'
import type { WorkspaceKernel } from '@velaros/workspace'
import type {
  FileFilterProvider,
  LoggerProvider,
  CommandProvider,
} from '@velaros/workspace'
import type { Logger } from '@shared/logger'
import type { WorkspacePathHelper } from '../../storage/workspace/utils/WorkspacePathHelper'
import type { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import { installApprovalProvider } from './WorkspaceApprovalContext'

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

  constructor(
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly commandRunner: WorkspaceCommandRunner,
    private readonly logger: Logger,
  ) {}

  /**
   * Returns the kernel for rootPath, creating it if needed.
   * Concurrent calls for the same root are deduplicated.
   */
  async getOrCreate(rootPath: string): Promise<WorkspaceKernel> {
    const existing = this.bridges.get(rootPath)
    if (existing) return existing.workspace

    let init = this.pending.get(rootPath)
    if (!init) {
      init = this.createBridge(rootPath).then((bridge) => {
        this.bridges.set(rootPath, bridge)
        this.pending.delete(rootPath)
        return bridge
      })
      this.pending.set(rootPath, init)
    }

    return (await init).workspace
  }

  /**
   * Synchronous get — throws if kernel has not been initialised yet.
   * Always call getOrCreate on first access.
   */
  get(rootPath: string): WorkspaceKernel {
    const bridge = this.bridges.get(rootPath)
    if (!bridge) {
      throw new Error(
        `WorkspaceKernelRegistry: kernel for "${rootPath}" not yet initialised. ` +
          `Call getOrCreate first.`,
      )
    }
    return bridge.workspace
  }

  /** True if a kernel has already been created for this root. */
  has(rootPath: string): boolean {
    return this.bridges.has(rootPath)
  }

  /** Returns the full bridge (workspace + agent tools + mcp) for a root. */
  getBridge(rootPath: string): VelarosWorkspaceBridge | undefined {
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
      },
      providers: {
        fileFilter: this.buildFileFilterProvider(),
        secretRedaction: createSecretRedactionProvider(),
        command: this.buildCommandProvider(),
        logger: this.buildLoggerProvider(log),
        // approval + policy are wired per-execution via providers object mutation
        // (see WorkspaceExecutionContext) so they carry the live abortSignal
        // and execution API for the specific agent turn.
      },
      plugins: [
        corePlugin(),
        typescriptPlugin({ syntaxValidator: true }),
        validationPlugin({
          // Only run tsc — it provides the most signal for TS/JS changes.
          // ESLint and Prettier are too slow for per-transaction validation;
          // agents can run them explicitly via run_command when needed.
          // tsc is scoped to TypeScript/TSX files only to avoid running on
          // unrelated changes (markdown, JSON, etc.).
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
    return bridge
  }

  // ---------------------------------------------------------------------------
  // Private: provider builders
  // ---------------------------------------------------------------------------

  /** Delegate path visibility checks to the existing WorkspacePathHelper rules. */
  private buildFileFilterProvider(): FileFilterProvider {
    const pathHelper = this.workspacePathHelper
    return {
      shouldInclude({ path }) {
        try {
          pathHelper.assertPathIsModelVisible(path)
          return true
        } catch {
          return false
        }
      },
    }
  }

  /** Wrap WorkspaceCommandRunner so workspace validators can run shell commands. */
  private buildCommandProvider(): CommandProvider {
    const runner = this.commandRunner
    return {
      async run(input) {
        const cmd = [input.command, ...(input.args ?? [])].join(' ')
        const result = await runner.runCommand(cmd, {
          cwd: input.cwd,
          timeoutMs: input.timeoutMs,
        })
        return {
          exitCode: result.exitCode ?? 1,
          stdout: result.stdout,
          stderr: result.stderr,
          durationMs: result.durationMs,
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
