import type {
  BrowserSiteContext,
  PlanTaskContract,
  PlanTaskNode,
  WorkspaceRootEntry,
  WorkspaceTaskTarget,
} from '@velaros/core/types'

import { type ProjectPlanTarget,WorkspaceTargets } from './workspace-targets'

/** Team 计划节点工厂，集中创建节点默认字段和 workspace target。 */
class TeamPlanNodes {
  /** 解析任务涉及的一个或多个项目目标。 */
  private readonly workspaceTargetResolver = new WorkspaceTargets()

  /** 根据任务摘要和工作区列表解析项目目标。 */
  public resolveProjectTargets(input: {
    taskSummary: string
    activeWorkspaceRoot?: LooseOptional<string>
    workspaceRoots?: WorkspaceRootEntry[]
  }): ProjectPlanTarget[] {
    return this.workspaceTargetResolver.resolveProjectTargets(input)
  }

  /** 创建项目 workspace target。 */
  public createProjectTarget(rootPath: LooseOptional<string>): WorkspaceTaskTarget {
    return this.workspaceTargetResolver.createProjectTarget(rootPath)
  }

  /** 创建通用计划节点，补齐 retryPolicy/artifactSchema/readScopes 等默认字段。 */
  public createNode(input: {
    id: string
    title: string
    objective: string
    kind: PlanTaskNode['kind']
    workerType: PlanTaskNode['workerType']
    dependsOn?: string[]
    allowedCapabilities: PlanTaskNode['allowedCapabilities']
    readScopes?: string[]
    writeScope: Nullable<string>
    workspaceTarget?: LooseOptional<WorkspaceTaskTarget>
    repairWorkspaceTarget?: LooseOptional<WorkspaceTaskTarget>
    contract?: Partial<PlanTaskContract>
    retryMaxAttempts: number
    replanOnFailure: boolean
  }): PlanTaskNode {
    const dependsOn = input.dependsOn ?? []
    const readScopes = input.readScopes ?? ['conversation', 'workspace', 'memory']
    const artifactSchema = 'structured-task-result@v1'
    const contract = this.buildNodeContract({
      ...input,
      dependsOn,
      readScopes,
      artifactSchema,
    })

    return {
      id: input.id,
      title: input.title,
      objective: input.objective,
      kind: input.kind,
      workerType: input.workerType,
      dependsOn,
      allowedCapabilities: input.allowedCapabilities,
      readScopes,
      writeScope: input.writeScope,
      workspaceTarget: (isPresent(input.workspaceTarget) ? input.workspaceTarget : null),
      repairWorkspaceTarget: (isPresent(input.repairWorkspaceTarget) ? input.repairWorkspaceTarget : null),
      artifactSchema,
      contract,
      retryPolicy: {
        maxAttempts: input.retryMaxAttempts,
        replanOnFailure: input.replanOnFailure,
      },
      required: true,
    }
  }

  private buildNodeContract(input: {
    id: string
    objective: string
    kind: PlanTaskNode['kind']
    workerType: PlanTaskNode['workerType']
    dependsOn: string[]
    allowedCapabilities: PlanTaskNode['allowedCapabilities']
    readScopes: string[]
    writeScope: Nullable<string>
    workspaceTarget?: LooseOptional<WorkspaceTaskTarget>
    artifactSchema: string
    contract?: Partial<PlanTaskContract>
  }): PlanTaskContract {
    return {
      inputs:
        input.contract?.inputs ??
        [
          `任务目标：${input.objective}`,
          `目标工作区：${this.formatWorkspaceTarget((isPresent(input.workspaceTarget) ? input.workspaceTarget : null))}`,
          `可读范围：${input.readScopes.join(', ') || '无'}`,
          `可写范围：${input.writeScope ?? '无'}`,
          `授权能力：${input.allowedCapabilities.join(', ') || '无'}`,
          !input.dependsOn.isEmpty
            ? `依赖节点：${input.dependsOn.join(', ')}`
            : '依赖节点：无',
        ],
      expectedOutputs:
        input.contract?.expectedOutputs ?? this.defaultExpectedOutputsForKind(input.kind),
      dependencies: input.contract?.dependencies ?? [...input.dependsOn],
      artifactSchema: input.contract?.artifactSchema ?? input.artifactSchema,
      summaryPrompt:
        input.contract?.summaryPrompt ??
        [
          '用结构化节点结果汇总，至少包含：Summary、Artifacts、Open issues、Handoff。',
          'Summary 写给协调者，不写给最终用户；synthesize 节点除外。',
          'Artifacts 记录可复用产物、改动路径、命令和验证状态。',
        ].join(' '),
    }
  }

  private defaultExpectedOutputsForKind(kind: PlanTaskNode['kind']): string[] {
    switch (kind) {
      case 'discover':
        return ['相关文件/事实/页面摘要', '可执行的后续改动范围', '阻塞点或未知项']
      case 'prepare':
        return ['执行前提和环境状态', '后续节点所需输入', '阻塞点和最小化解法']
      case 'mutate':
        return ['改动路径列表', '实现摘要', '需要验证的命令或检查项', '交给 verify 的注意事项']
      case 'verify':
        return ['验证命令和结果', '已验证/未验证/失败项', '必要修复建议']
      case 'synthesize':
        return ['最终答复', '验证状态', '剩余风险或后续建议']
    }
  }

  private formatWorkspaceTarget(target: Nullable<WorkspaceTaskTarget>): string {
    if (!target) {
      return '继承当前会话'
    }

    switch (target.kind) {
      case 'project':
        return target.rootPath ? `项目工作区 ${target.rootPath}` : '当前项目工作区'
      case 'session':
        return target.rootPath ? `session 工区 ${target.rootPath}` : 'session 工区'
      case 'browser-site':
        return target.browserUrl ? `浏览器页面 ${target.browserUrl}` : '当前浏览器页面'
      case 'system':
        return '系统环境'
    }
  }

  /** 创建浏览器发现节点。 */
  public createBrowserNode(
    taskSummary: string,
    browserSiteContext?: LooseOptional<BrowserSiteContext>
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
        rootPath: (isPresent(browserSiteContext?.workspaceRoot) ? browserSiteContext?.workspaceRoot : null),
        browserUrl: (isPresent(browserSiteContext?.url) ? browserSiteContext?.url : null),
      },
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
  }

  /** 创建浏览器验证节点；失败时可指向对应项目修复目标。 */
  public createBrowserVerifyNode(input: {
    id: string
    taskSummary: string
    dependsOn: string[]
    browserSiteContext?: LooseOptional<BrowserSiteContext>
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
        rootPath: (isPresent(input.browserSiteContext?.workspaceRoot) ? input.browserSiteContext?.workspaceRoot : null),
        browserUrl: (isPresent(input.browserSiteContext?.url) ? input.browserSiteContext?.url : null),
      },
      repairWorkspaceTarget: input.repairWorkspaceTarget,
      retryMaxAttempts: 1,
      replanOnFailure: true,
    })
  }
}

export { TeamPlanNodes }
export type { ProjectPlanTarget }
export { TeamPlanNodes as TeamPlanNodeFactory }
