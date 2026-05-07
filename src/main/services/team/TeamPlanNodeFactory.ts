import type {
  BrowserSiteContext,
  PlanTaskNode,
  WorkspaceRootEntry,
  WorkspaceTaskTarget,
} from '@shared/types'
import {
  WorkspaceTargetResolver,
  type ProjectPlanTarget,
} from './WorkspaceTargetResolver'

class TeamPlanNodeFactory {
  private readonly workspaceTargetResolver = new WorkspaceTargetResolver()

  resolveProjectTargets(input: {
    taskSummary: string
    activeWorkspaceRoot?: string | null
    workspaceRoots?: WorkspaceRootEntry[]
  }): ProjectPlanTarget[] {
    return this.workspaceTargetResolver.resolveProjectTargets(input)
  }

  createProjectTarget(rootPath: string | null | undefined): WorkspaceTaskTarget {
    return this.workspaceTargetResolver.createProjectTarget(rootPath)
  }

  createNode(input: {
    id: string
    title: string
    objective: string
    kind: PlanTaskNode['kind']
    workerType: PlanTaskNode['workerType']
    dependsOn?: string[]
    allowedCapabilities: PlanTaskNode['allowedCapabilities']
    readScopes?: string[]
    writeScope: string | null
    workspaceTarget?: WorkspaceTaskTarget | null
    repairWorkspaceTarget?: WorkspaceTaskTarget | null
    retryMaxAttempts: number
    replanOnFailure: boolean
  }): PlanTaskNode {
    return {
      id: input.id,
      title: input.title,
      objective: input.objective,
      kind: input.kind,
      workerType: input.workerType,
      dependsOn: input.dependsOn ?? [],
      allowedCapabilities: input.allowedCapabilities,
      readScopes: input.readScopes ?? ['conversation', 'workspace', 'memory'],
      writeScope: input.writeScope,
      workspaceTarget: input.workspaceTarget ?? null,
      repairWorkspaceTarget: input.repairWorkspaceTarget ?? null,
      artifactSchema: 'structured-task-result@v1',
      retryPolicy: {
        maxAttempts: input.retryMaxAttempts,
        replanOnFailure: input.replanOnFailure,
      },
      required: true,
    }
  }

  createBrowserNode(
    taskSummary: string,
    browserSiteContext?: BrowserSiteContext | null
  ): PlanTaskNode {
    return this.createNode({
      id: 'browser-discover',
      title: '检查目标网站',
      objective: [
        `打开或检查用户提到的目标网站/页面：${taskSummary}`,
        '仅使用 browser 能力，整理页面标题、URL、关键内容、截图/快照路径和阻塞点。',
        '不要读取或修改普通 session/项目工作区；后续 worker 只依赖你的文字摘要和 browser 工区产物路径。',
      ].join('\n'),
      kind: 'discover',
      workerType: 'browser',
      allowedCapabilities: ['general', 'browser', 'memory', 'knowledge'],
      readScopes: ['conversation', 'browser', 'memory'],
      writeScope: 'browser',
      workspaceTarget: {
        kind: 'browser-site',
        rootPath: browserSiteContext?.workspaceRoot ?? null,
        browserUrl: browserSiteContext?.url ?? null,
      },
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
  }

  createBrowserVerifyNode(input: {
    id: string
    taskSummary: string
    dependsOn: string[]
    browserSiteContext?: BrowserSiteContext | null
    repairWorkspaceTarget: WorkspaceTaskTarget
    label?: string
  }): PlanTaskNode {
    const labelPrefix = input.label ? `${input.label} ` : ''
    return this.createNode({
      id: input.id,
      title: `浏览器验证${input.label ? ` ${input.label}` : ''}`,
      objective: [
        `在当前可见浏览器页面中验证 ${labelPrefix}改动是否满足用户目标：${input.taskSummary}`,
        '优先复用当前页面，不要关闭页面；必要时刷新、检查 DOM/控制台/截图，并记录 browser 工区产物路径。',
        '如果页面验证失败，明确指出失败现象、疑似归属项目和最小修复建议。',
      ].join('\n'),
      kind: 'verify',
      workerType: 'browser',
      dependsOn: input.dependsOn,
      allowedCapabilities: ['general', 'browser', 'memory', 'knowledge'],
      readScopes: ['conversation', 'browser', 'memory'],
      writeScope: 'browser',
      workspaceTarget: {
        kind: 'browser-site',
        rootPath: input.browserSiteContext?.workspaceRoot ?? null,
        browserUrl: input.browserSiteContext?.url ?? null,
      },
      repairWorkspaceTarget: input.repairWorkspaceTarget,
      retryMaxAttempts: 1,
      replanOnFailure: true,
    })
  }
}

export { TeamPlanNodeFactory }
export type { ProjectPlanTarget }
