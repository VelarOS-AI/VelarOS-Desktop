import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import { isEmpty, optionalWhen } from '@velaros-ai/core'
import { isProjectRootSource } from '@velaros-ai/project'

import type {
  DesktopDiscoveredProject,
  DesktopProjectDiscoveryConfig,
  DesktopProjectDiscoveryOptions,
  DesktopProjectRescanResult,
} from '@velaros/ipc'

import type { ConfigStoreApi } from '../../../../main/platform/application/state/ConfigStore'
import type { WorkspaceDomainService } from '../domain'

import type { ProjectDiscoveryCandidate, ProjectDiscoveryStore } from './ProjectDiscoveryStore'

/** Desktop 的项目发现服务；只负责扫描候选并补全项目画像。 */
class ProjectDiscoveryService {
  constructor(
    private readonly workspaceRootService: WorkspaceRootServiceApi,
    private readonly workspaceDomainService: WorkspaceDomainService,
    private readonly store: ProjectDiscoveryStore,
    private readonly configStore: ConfigStoreApi
  ) {}

  public async discoverProjects(
    sessionId: string,
    options?: DesktopProjectDiscoveryOptions
  ): Promise<DesktopDiscoveredProject[]> {
    const candidates = await this.store.discoverProjects(
      this.resolveDiscoveryOptions(sessionId, options)
    )

    return Promise.all(
      candidates.map((candidate) => this.hydrateDiscoveredProject(sessionId, candidate))
    )
  }

  public async rescan(sessionId: string): Promise<DesktopProjectRescanResult> {
    const discoveryOptions = this.resolveDiscoveryOptions(sessionId, {
      refresh: true,
      limit: 200,
    })
    const projects = await this.discoverProjects(sessionId, discoveryOptions)

    return {
      refreshedAt: Date.now(),
      projectCount: projects.length,
      roots: discoveryOptions.rootPaths ?? [],
      maxDepth: discoveryOptions.maxDepth ?? this.getConfig().maxDepth,
    }
  }

  private resolveDiscoveryOptions(
    sessionId: string,
    options?: DesktopProjectDiscoveryOptions
  ): DesktopProjectDiscoveryOptions {
    const config = this.getConfig()
    const projectRoots = this.workspaceRootService
      .listRoots(sessionId)
      .filter((entry) => isProjectRootSource(entry.source))
      .map((entry) => entry.path)

    return {
      ...options,
      rootPaths:
        options?.rootPaths && !isEmpty(options.rootPaths)
          ? options.rootPaths
          : !isEmpty(config.scanRoots)
            ? config.scanRoots
            : optionalWhen(!isEmpty(projectRoots), projectRoots),
      maxDepth: options?.maxDepth ?? config.maxDepth,
      excludeNames:
        options?.excludeNames && !isEmpty(options.excludeNames)
          ? options.excludeNames
          : config.excludeNames,
    }
  }

  private async hydrateDiscoveredProject(
    sessionId: string,
    candidate: ProjectDiscoveryCandidate
  ): Promise<DesktopDiscoveredProject> {
    const projectInfo = await this.workspaceRootService.runWithRootOverride(
      sessionId,
      candidate.path,
      () => this.workspaceDomainService.getProjectInfo()
    )

    return {
      path: candidate.path,
      name: projectInfo.name ?? candidate.name,
      projectKinds: [projectInfo.framework, projectInfo.language].filter(Boolean) as string[],
      markers: [],
      packageManager: projectInfo.packageManager,
      packageName: projectInfo.name || undefined,
      scripts: projectInfo.scripts,
      hasGit: candidate.hasGit,
      repoRoot: candidate.repoRoot,
      lastModifiedAt: candidate.lastModifiedAt,
      confidence: this.computeConfidence(
        candidate.hasGit,
        projectInfo.hasTests || projectInfo.hasBuild
      ),
    }
  }

  private computeConfidence(hasGit: boolean, hasProjectSignals: boolean): number {
    if (hasGit && hasProjectSignals) return 0.96
    if (hasProjectSignals) return 0.88
    if (hasGit) return 0.72
    return 0.55
  }

  private getConfig(): DesktopProjectDiscoveryConfig {
    return this.configStore.store.project.discovery
  }
}

export { ProjectDiscoveryService }
