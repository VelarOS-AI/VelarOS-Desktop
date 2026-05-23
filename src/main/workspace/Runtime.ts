import { BrowserWindow } from 'electron'

import { IpcChannel } from '@velaros/ipc'

import type { SystemWorkspaceFilesChangedEvent } from '@shared/types'

import type { WorkspaceRuntime } from '../bootstrap/RuntimeTypes'
import { typedIpc } from '../ipc/TypedIpc'
import { storagePathService } from '../storage/core/PathService'

import { CommandHelper } from './storage/commands/Helpers'
import { CommandRunner } from './storage/commands/Runner'
import { CommandVerification } from './storage/commands/Verification'
import { GitNewFileTracker } from './storage/git/NewFileTracker'
import { GitParser } from './storage/git/Parser'
import { GitStore } from './storage/git/Store'
import { WorkspacePaths } from './storage/Paths'
import {
  WorkspaceAgentSignalsCoordinator,
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
  WorkspaceTransactionPreviewCache,
  WorkspaceVerificationService,
} from './domain'

const log = Log.tag('createWorkspaceRuntime')

function emitWorkspaceFilesChanged(event: SystemWorkspaceFilesChangedEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      typedIpc.renderer.send(window.webContents, IpcChannel.System_WorkspaceFilesChanged, event)
    }
  }
}

/**
 * Creates the workspace runtime.
 *
 * All file I/O (reads, writes, search, symbols) now goes through the
 * @velaros/workspace kernel. The storage layer retains only what the
 * kernel doesn't cover: Git operations and shell command execution.
 *
 * WorkspaceKernelRegistry — one Workspace instance per project root (lazy).
 *   Covers: file read/write/search/symbols, transactions, validation,
 *            locking, rollback, plugins (typescript, jsts, lsp, …)
 *
 * WorkspaceDomainService — thin façade exposing kernel + git + commands.
 */
function createWorkspaceRuntime(): WorkspaceRuntime {
  const workspaceRootService = new WorkspaceRootService()
  const workspacePaths = new WorkspacePaths(workspaceRootService)
  const commandHelper = new CommandHelper()
  const commandVerification = new CommandVerification()
  const gitParser = new GitParser()
  const gitNewFileTracker = new GitNewFileTracker()

  const commandRunner = new CommandRunner(
    commandHelper,
    workspacePaths,
    commandVerification,
  )
  const gitStore = new GitStore(gitParser, workspacePaths)

  // kernelRegistry 必须在 verificationService 之前声明：verificationService 的
  // lazy script detector 闭包里会引用 workspaceKernelRegistry，原本依赖 TDZ
  // 兼容性才能不报错；提前声明让阅读顺序与执行顺序一致，也便于未来加 strict 选项。
  const workspaceTransactionPreviewCache = new WorkspaceTransactionPreviewCache(
    storagePathService.getFileChangeSnapshotPath()
  )

  const workspaceKernelRegistry = new WorkspaceKernelRegistry(
    workspacePaths,
    commandRunner,
    log,
    workspaceTransactionPreviewCache,
    async (rootPath, paths) => {
      await gitNewFileTracker.trackNewFiles(rootPath, paths)
    },
  )

  const workspaceVerificationService = new WorkspaceVerificationService(
    commandRunner,
    async () => {
      // Lazy project script detection via kernel (kernel created on demand)
      try {
        const kernel = await workspaceKernelRegistry.getOrCreate(
          workspaceRootService.getExecutionRootPath(),
        )
        const result = await kernel.read({ path: 'package.json' })
        const pkg = JSON.parse(result.content ?? '{}')
        return pkg.scripts ?? {}
      } catch (error) {
        log.debug('懒加载检测项目脚本失败', { error })
        return {}
      }
    },
  )

  const workspaceDomainService = new WorkspaceDomainService(
    commandRunner,
    gitStore,
    workspaceVerificationService,
    workspaceKernelRegistry,
    workspaceRootService,
    workspaceTransactionPreviewCache,
  )

  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    async (rootPath, paths) => {
      await gitNewFileTracker.trackNewFiles(rootPath, paths)
    },
    (event) => {
      emitWorkspaceFilesChanged({
        kind: 'velaros.systemWorkspaceFilesChanged',
        ...event,
      })
    },
  )
  workspaceAgentSignals.start()

  return {
    workspaceRootService,
    workspaceDomainService,
    workspaceKernelRegistry,
    workspaceAgentSignals,
  }
}

export { createWorkspaceRuntime }
