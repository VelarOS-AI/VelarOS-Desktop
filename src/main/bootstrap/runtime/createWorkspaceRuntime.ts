import {
  WorkspaceDomainService,
  WorkspaceKernelRegistry,
  WorkspaceRootService,
  WorkspaceVerificationService,
} from '../../domain/workspace'
import { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import { WorkspaceGitStore } from '../../storage/workspace/WorkspaceGitStore'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import { WorkspaceGitHelper } from '../../storage/workspace/utils/WorkspaceGitHelper'
import { WorkspacePathHelper } from '../../storage/workspace/utils/WorkspacePathHelper'
import { WorkspaceVerificationHelper } from '../../storage/workspace/utils/WorkspaceVerificationHelper'
import type { WorkspaceRuntime } from './MainProcessRuntimeTypes'

const log = Log.tag('createWorkspaceRuntime')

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
  const workspacePathHelper = new WorkspacePathHelper(workspaceRootService)
  const workspaceCommandHelper = new WorkspaceCommandHelper()
  const workspaceVerificationHelper = new WorkspaceVerificationHelper()
  const workspaceGitHelper = new WorkspaceGitHelper()

  const workspaceCommandRunner = new WorkspaceCommandRunner(
    workspaceCommandHelper,
    workspacePathHelper,
    workspaceVerificationHelper,
  )
  const workspaceGitStore = new WorkspaceGitStore(workspaceGitHelper, workspacePathHelper)

  const workspaceVerificationService = new WorkspaceVerificationService(
    workspaceCommandRunner,
    async () => {
      // Lazy project script detection via kernel (kernel created on demand)
      try {
        const kernel = await workspaceKernelRegistry.getOrCreate(
          workspaceRootService.getExecutionRootPath(),
        )
        const result = await kernel.read({ path: 'package.json' })
        const pkg = JSON.parse(result.content ?? '{}')
        return pkg.scripts ?? {}
      } catch {
        return {}
      }
    },
  )

  const workspaceKernelRegistry = new WorkspaceKernelRegistry(
    workspacePathHelper,
    workspaceCommandRunner,
    log,
  )

  const workspaceDomainService = new WorkspaceDomainService(
    workspaceCommandRunner,
    workspaceGitStore,
    workspaceVerificationService,
    workspaceKernelRegistry,
    workspaceRootService,
  )

  return {
    workspaceRootService,
    workspaceDomainService,
    workspaceKernelRegistry,
  }
}

export { createWorkspaceRuntime }
