import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { isObject, isString, Log } from '@velaros-ai/core'
import type { TurnContextAppendHub } from '@velaros-ai/core/utils/TurnContextLedger'

import type { DesktopProjectFilesChangedEvent } from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'

import type { WorkspaceRuntime } from '../bootstrap/RuntimeTypes'
import { codeIntelligenceService } from '../codeIntelligence/Runtime'
import type { ConfigStore } from '../config/Store'
import { typedIpc } from '../ipc/TypedIpc'
import { storagePathService } from '../storage/core/PathService'

import { readWorkspacePackageJson } from './domain/ProjectMetadata'
import { ProjectDiscoveryService } from './project/ProjectDiscovery'
import { ProjectDiscoveryStore } from './project/ProjectDiscoveryStore'
import { WorkspaceSnapshotService } from './snapshot/WorkspaceSnapshotService'
import { CommandHelper } from './storage/commands/Helpers'
import { CommandRunner } from './storage/commands/Runner'
import { CommandVerification } from './storage/commands/Verification'
import { GitNewFileTracker } from './storage/git/NewFileTracker'
import { GitParser } from './storage/git/Parser'
import { GitStore } from './storage/git/Store'
import { WorkspaceCollaborationCoordinator } from './collaboration'
import {
  ProjectKernelRegistry,
  ProjectVerificationService,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceDomainService,
  WorkspaceRootService,
  WorkspaceTransactionPreviewCache,
} from './domain'
import { WorkspacePaths } from './Paths'
import { ProjectSandboxService, ProjectWritebackCoordinator } from './sandbox'

const log = Log.tag('createWorkspaceRuntime')

interface CreateWorkspaceRuntimeOptions {
  onProjectFilesChanged?: (event: DesktopProjectFilesChangedEvent) => void
  /** 环境回合上下文可见写入广播总线（每宿主一个实例，由 composition 注入）。 */
  turnContextAppendHub?: TurnContextAppendHub
}

type WorkspaceFilesChangedEventPayload = Omit<DesktopProjectFilesChangedEvent, 'kind'>

function normalizePackageScripts(value: unknown): Record<string, string> {
  if (!isObject(value)) return {}

  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => isString(entry[1]))
  )
}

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

  const commandRunner = new CommandRunner(
    commandHelper,
    workspacePaths,
    commandVerification,
    workspaceCollaborationCoordinator
  )
  const gitStore = new GitStore(gitParser, workspacePaths)

  // kernelRegistry 必须在 verificationService 之前声明：verificationService 的
  // lazy script detector 闭包里会引用 workspaceKernelRegistry，原本依赖 TDZ
  // 兼容性才能不报错；提前声明让阅读顺序与执行顺序一致，也便于未来加 strict 选项。
  const workspaceTransactionPreviewCache = new WorkspaceTransactionPreviewCache(
    storagePathService.getFileChangeSnapshotPath()
  )

  const notifyWorkspaceFilesChanged = (event: WorkspaceFilesChangedEventPayload): void => {
    const changeEvent: DesktopProjectFilesChangedEvent = {
      kind: 'velaros.projectFilesChanged',
      ...event,
      source: event.source ?? 'filesystem-watch',
    }
    options.onProjectFilesChanged?.(changeEvent)
    emitWorkspaceFilesChanged(changeEvent)
  }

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
    () => workspaceRootService.getCurrentAgentSurfaceId() === 'workbench-ai'
  )

  const workspaceVerificationService = new ProjectVerificationService(
    commandRunner,
    async () => {
      // 通过内核懒检测项目脚本，内核会按需创建。
      try {
        const kernel = await workspaceKernelRegistry.getOrCreate(
          workspaceRootService.getExecutionRootPath()
        )
        const pkg = await readWorkspacePackageJson(
          kernel,
          workspaceRootService.getExecutionRootPath(),
          log
        )
        return normalizePackageScripts(pkg?.scripts)
      } catch (error) {
        log.debug('project package script detection failed', { error: String(error) })
        return {}
      }
    },
    async () => {
      // 按 lock 文件探测包管理器；未探测到时回落 null → 验证命令用 `npm run`。
      const rootPath = workspaceRootService.getExecutionRootPath()
      if (existsSync(join(rootPath, 'bun.lock')) || existsSync(join(rootPath, 'bun.lockb')))
        return 'bun'
      if (existsSync(join(rootPath, 'pnpm-lock.yaml'))) return 'pnpm'
      if (existsSync(join(rootPath, 'yarn.lock'))) return 'yarn'
      if (existsSync(join(rootPath, 'package-lock.json'))) return 'npm'
      return null
    }
  )

  const workspaceSnapshotService = new WorkspaceSnapshotService()
  const workspaceSandboxService = new ProjectSandboxService()
  const workspaceWritebackCoordinator = new ProjectWritebackCoordinator(workspaceSandboxService)
  const workspaceDomainService = new WorkspaceDomainService(
    commandRunner,
    gitStore,
    workspaceVerificationService,
    workspaceKernelRegistry,
    workspaceRootService,
    workspaceTransactionPreviewCache,
    workspaceSnapshotService,
    notifyWorkspaceFilesChanged,
    workspaceCollaborationCoordinator
  )

  const workspaceAgentSignals = new WorkspaceAgentSignalsCoordinator(
    workspaceRootService,
    // 文件监听只负责刷新与外部触达；自动 git add 仅由 Workbench Agent 事务和手动新建触发。
    async () => undefined,
    notifyWorkspaceFilesChanged,
    workspaceCollaborationCoordinator,
    options.turnContextAppendHub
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
    workspaceSandboxService,
    workspaceWritebackCoordinator,
    projectDiscoveryService,
  }
}

export { createWorkspaceRuntime }
