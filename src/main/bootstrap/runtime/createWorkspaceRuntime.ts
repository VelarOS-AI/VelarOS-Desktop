import {
  WorkspaceDomainService,
  WorkspaceFileChangeStore,
  WorkspaceMutationCoordinator,
  WorkspaceRootService,
  WorkspaceVerificationService,
} from '../../domain/workspace'
import { WorkspaceCodeStore } from '../../storage/workspace/WorkspaceCodeStore'
import { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import { WorkspaceFileStore } from '../../storage/workspace/WorkspaceFileStore'
import { WorkspaceGitStore } from '../../storage/workspace/WorkspaceGitStore'
import { WorkspaceImpactStore } from '../../storage/workspace/WorkspaceImpactStore'
import { WorkspaceProjectStore } from '../../storage/workspace/WorkspaceProjectStore'
import { WorkspaceCodeHelper } from '../../storage/workspace/utils/WorkspaceCodeHelper'
import { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import { WorkspaceEditHelper } from '../../storage/workspace/utils/WorkspaceEditHelper'
import { WorkspaceGitHelper } from '../../storage/workspace/utils/WorkspaceGitHelper'
import { WorkspaceImpactHelper } from '../../storage/workspace/utils/WorkspaceImpactHelper'
import { WorkspacePathHelper } from '../../storage/workspace/utils/WorkspacePathHelper'
import { WorkspaceProjectHelper } from '../../storage/workspace/utils/WorkspaceProjectHelper'
import { WorkspaceSearchHelper } from '../../storage/workspace/utils/WorkspaceSearchHelper'
import { WorkspaceVerificationHelper } from '../../storage/workspace/utils/WorkspaceVerificationHelper'
import { storagePathService } from '../../storage/core/PathService'
import type { WorkspaceRuntime } from './MainProcessRuntimeTypes'

/**
 * 创建工作区 runtime。
 *
 * 执行过程：
 * 1. RootService 保存“当前 session 正在哪个工作区”。
 * 2. Helper 负责路径、搜索、编辑、命令、Git 等底层细节。
 * 3. Store 组合 Helper 执行真正的 I/O。
 * 4. DomainService 对上暴露稳定的工作区能力。
 */
function createWorkspaceRuntime(): WorkspaceRuntime {
  // RootService 是工作区上下文源头，后续所有路径解析都要通过它。
  const workspaceRootService = new WorkspaceRootService()
  const workspacePathHelper = new WorkspacePathHelper(workspaceRootService)
  const workspaceSearchHelper = new WorkspaceSearchHelper()
  const workspaceEditHelper = new WorkspaceEditHelper()
  const workspaceCommandHelper = new WorkspaceCommandHelper()
  const workspaceVerificationHelper = new WorkspaceVerificationHelper()
  const workspaceGitHelper = new WorkspaceGitHelper()
  const workspaceCodeHelper = new WorkspaceCodeHelper()
  const workspaceImpactHelper = new WorkspaceImpactHelper()
  const workspaceProjectHelper = new WorkspaceProjectHelper()

  // 文件、命令、Git、代码索引等 Store 分开创建，避免一个类同时承担所有 I/O。
  const workspaceFileStore = new WorkspaceFileStore(
    workspacePathHelper,
    workspaceSearchHelper,
    workspaceEditHelper
  )
  const workspaceCommandRunner = new WorkspaceCommandRunner(
    workspaceCommandHelper,
    workspacePathHelper,
    workspaceVerificationHelper
  )
  const workspaceGitStore = new WorkspaceGitStore(workspaceGitHelper, workspacePathHelper)
  const workspaceCodeStore = new WorkspaceCodeStore(workspaceFileStore, workspaceCodeHelper)
  const workspaceImpactStore = new WorkspaceImpactStore(
    workspaceCodeStore,
    workspaceFileStore,
    workspaceCodeHelper,
    workspaceImpactHelper
  )
  const workspaceProjectStore = new WorkspaceProjectStore(
    workspaceFileStore,
    workspacePathHelper,
    workspaceProjectHelper
  )
  const workspaceVerificationService = new WorkspaceVerificationService(
    workspaceProjectStore,
    workspaceCommandRunner
  )
  const workspaceFileChangeStore = new WorkspaceFileChangeStore(
    storagePathService.getFileChangeSnapshotPath()
  )
  const workspaceMutationCoordinator = new WorkspaceMutationCoordinator()

  // DomainService 是上层 Service/Tool 的唯一工作区门面。
  return {
    workspaceRootService,
    workspaceMutationCoordinator,
    workspaceDomainService: new WorkspaceDomainService(
      workspaceFileStore,
      workspaceCommandRunner,
      workspaceCodeStore,
      workspaceGitStore,
      workspaceImpactStore,
      workspaceProjectStore,
      workspaceVerificationService,
      workspaceFileChangeStore,
      workspaceEditHelper,
      workspaceMutationCoordinator
    ),
  }
}

export { createWorkspaceRuntime }
