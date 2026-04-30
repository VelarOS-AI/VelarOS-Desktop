import {
  WorkspaceDomainService,
  WorkspaceFileChangeStore,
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

function createWorkspaceRuntime(): WorkspaceRuntime {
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

  return {
    workspaceRootService,
    workspaceDomainService: new WorkspaceDomainService(
      workspaceFileStore,
      workspaceCommandRunner,
      workspaceCodeStore,
      workspaceGitStore,
      workspaceImpactStore,
      workspaceProjectStore,
      workspaceVerificationService,
      workspaceFileChangeStore,
      workspaceEditHelper
    ),
  }
}

export { createWorkspaceRuntime }
