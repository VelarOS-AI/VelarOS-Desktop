import { CommandHelper } from '@main/host/commands/CommandHelper'
import { CommandVerification } from '@main/host/commands/CommandVerification'
import { codeIntelligenceService } from '@mods/project/main/code/Runtime'
import { WorkspaceCollaborationCoordinator } from '@mods/project/main/collaboration'
import {
  ProjectKernelRegistry,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceDomainService,
  WorkspaceRootService,
  WorkspaceTransactionPreviewCache,
} from '@mods/project/main/domain'
import { WorkspacePaths } from '@mods/project/main/Paths'
import { ProjectDiscoveryService } from '@mods/project/main/project/ProjectDiscovery'
import { ProjectDiscoveryStore } from '@mods/project/main/project/ProjectDiscoveryStore'
import { ProjectSandboxService, ProjectWritebackCoordinator } from '@mods/project/main/sandbox'
import { WorkspaceRunAttribution } from '@mods/project/main/snapshot/WorkspaceRunAttribution'
import { WorkspaceSnapshotService } from '@mods/project/main/snapshot/WorkspaceSnapshotService'
import { CommandRunner } from '@mods/project/main/storage/commands/Runner'
import { GitNewFileTracker } from '@mods/project/main/storage/git/NewFileTracker'
import { GitParser } from '@mods/project/main/storage/git/Parser'
import { GitStore } from '@mods/project/main/storage/git/Store'
import type { TurnContextAppendHub } from '@velaros-ai/agent'
import { Log } from '@velaros-ai/core'

import type { DesktopProjectFilesChangedEvent } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { WorkspaceRuntime } from '../../bootstrap/RuntimeTypes'
import type { ConfigStore } from '../../config/Store'
import { typedIpc } from '../../ipc/TypedIpc'
import { storagePathService } from '../../storage/core/PathService'

const log = Log.tag('createWorkspaceRuntime')

interface CreateWorkspaceRuntimeOptions {
  onProjectFilesChanged?: (event: DesktopProjectFilesChangedEvent) => void
  /** 环境回合上下文可见写入广播总线（每宿主一个实例，由 composition 注入）。 */
  turnContextAppendHub?: TurnContextAppendHub
}

type WorkspaceFilesChangedEventPayload = Omit<DesktopProjectFilesChangedEvent, 'kind'>

function emitWorkspaceFilesChanged(event: DesktopProjectFilesChangedEvent): void {
  typedIpc.renderer.broadcast(IpcChannel.Project_FilesChanged, event)
}

/**
 * 创建工作区运行时。
 *
 * 所有文件读写、搜索和符号能力现在都经过工作区内核。
 * 存储层只保留内核未覆盖的能力：版本控制操作和命令执行。
 *
 * 工作区内核注册表会为每个项目根目录懒创建一个实例。
 *   覆盖：文件读写、搜索、符号、事务和校验。
 *            锁、回滚和插件能力。
 *
 * 工作区领域服务是暴露内核、版本控制和命令能力的轻量门面。
 */
function createWorkspaceRuntime(
  configStore: ConfigStore,
  options: CreateWorkspaceRuntimeOptions = {}
): WorkspaceRuntime {
  const workspaceRootService = new WorkspaceRootService({
    getBrowserSearchEngine: () => configStore.store.browser.searchEngine,
  })
  const workspaceCollaborationCoordinator = new WorkspaceCollaborationCoordinator()
  const workspacePaths = new WorkspacePaths(workspaceRootService)
  const commandHelper = new CommandHelper()
  const commandVerification = new CommandVerification()
  const gitParser = new GitParser()
  const gitNewFileTracker = new GitNewFileTracker()

  const notifyWorkspaceFilesChanged = (event: WorkspaceFilesChangedEventPayload): void => {
    const changeEvent: DesktopProjectFilesChangedEvent = {
      kind: 'velaros.projectFilesChanged',
      ...event,
      source: event.source ?? 'filesystem-watch',
    }
    options.onProjectFilesChanged?.(changeEvent)
    emitWorkspaceFilesChanged(changeEvent)
  }

  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    // 文件监听只负责刷新与外部触达；自动 git add 仅由 Workbench Agent 事务和手动新建触发。
    async () => undefined,
    notifyWorkspaceFilesChanged,
    workspaceCollaborationCoordinator,
    options.turnContextAppendHub
  )
  // 每轮改动的归属账本：文件监听报原始事件，内核写入与 Agent 命令报 Agent 的动手痕迹，用户在界面上的
  // 操作报 AI 之外的改动；「本轮改动」与回溯据此只认 Agent 的改动。
  const workspaceRunAttribution = new WorkspaceRunAttribution(workspaceAgentSignals)

  const commandRunner = new CommandRunner(
    commandHelper,
    workspacePaths,
    commandVerification,
    workspaceCollaborationCoordinator,
    workspaceRunAttribution
  )
  const gitStore = new GitStore(gitParser, workspacePaths)

  const workspaceTransactionPreviewCache = new WorkspaceTransactionPreviewCache(
    storagePathService.getFileChangeSnapshotPath()
  )

  const workspaceKernelRegistry = new ProjectKernelRegistry(
    workspacePaths,
    commandRunner,
    log,
    workspaceTransactionPreviewCache,
    async (rootPath, paths) => {
      await gitNewFileTracker.trackNewFiles(rootPath, paths)
    },
    'metadata',
    codeIntelligenceService,
    () => workspaceRootService.getCurrentSessionId(),
    notifyWorkspaceFilesChanged,
    () => workspaceRootService.getCurrentAgentSurfaceId() === 'workbench-ai',
    workspaceRunAttribution
  )

  const workspaceSnapshotService = new WorkspaceSnapshotService(undefined, workspaceRunAttribution)
  const workspaceSandboxService = new ProjectSandboxService()
  const workspaceWritebackCoordinator = new ProjectWritebackCoordinator(workspaceSandboxService)
  const workspaceDomainService = new WorkspaceDomainService(
    commandRunner,
    gitStore,
    workspaceKernelRegistry,
    workspaceRootService,
    workspaceTransactionPreviewCache,
    workspaceSnapshotService,
    notifyWorkspaceFilesChanged,
    workspaceCollaborationCoordinator,
    workspaceRunAttribution
  )

  workspaceAgentSignals.start()
  const projectDiscoveryService = new ProjectDiscoveryService(
    workspaceRootService,
    workspaceDomainService,
    new ProjectDiscoveryStore(),
    configStore
  )

  return {
    workspaceRootService,
    workspaceDomainService,
    workspaceKernelRegistry,
    workspaceAgentSignals,
    workspaceCollaborationCoordinator,
    workspaceRunAttribution,
    workspaceSandboxService,
    workspaceWritebackCoordinator,
    projectDiscoveryService,
  }
}

export { createWorkspaceRuntime }
