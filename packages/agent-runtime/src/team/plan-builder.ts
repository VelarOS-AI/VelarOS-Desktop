import type {
  BrowserSiteContext,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  StructuredTaskResult,
  ThinkingDepth,
  WorkspaceRootEntry,
} from '@velaros/core/types'

import { type ProjectPlanTarget,TeamPlanNodes } from './plan-node'
import { TeamPlanRepair } from './plan-repair'

export interface TeamPlanBuildContext {
  /** 当前激活工作区根。 */
  activeWorkspaceRoot?: LooseOptional<string>
  /** 当前浏览器站点上下文。 */
  browserSiteContext?: LooseOptional<BrowserSiteContext>
  /** 当前会话已登记工作区列表。 */
  workspaceRoots?: WorkspaceRootEntry[]
}

/**
 * Team 计划构建器。
 *
 * 根据 IntentEnvelope 生成 PlanGraphPatch。计划图由多个节点组成：
 * discover/prepare 收集上下文，mutate 执行修改，verify 验证，synthesize 汇总。
 */
class TeamPlanner {
  /** 创建节点和解析项目目标的工厂。 */
  private readonly nodeFactory = new TeamPlanNodes()
  /** 验证失败后构建修复 patch。 */
  private readonly repairHelper = new TeamPlanRepair(this.nodeFactory)

  /** 生成初始团队计划。 */
  public buildPlan(
    intent: IntentEnvelope,
    taskSummary: string,
    budgetClass: ThinkingDepth,
    context: TeamPlanBuildContext = {}
  ): PlanGraphPatch {
    // workflow 是顶层分流：不同任务类型对应不同节点拓扑。
    switch (intent.workflowType) {
      case 'coding-task':
        return this.buildCodingPlan(
          taskSummary,
          budgetClass,
          intent.requiresApproval,
          intent.needsBrowser,
          context
        )
      case 'system-task':
        return this.buildSystemPlan(
          taskSummary,
          budgetClass,
          intent.requiresApproval,
          intent.needsBrowser,
          context
        )
      case 'architecture-task':
        return this.buildArchitecturePlan(taskSummary, budgetClass, intent.needsBrowser, context)
      default:
        return this.buildChatPlan(taskSummary, budgetClass, intent.needsBrowser, context)
    }
  }

  /** 验证失败时生成追加修复计划。 */
  public buildRepairPatch(
    intent: IntentEnvelope,
    failedNode: PlanTaskNode,
    failedResult: StructuredTaskResult,
    budgetClass: ThinkingDepth
  ): PlanGraphPatch {
    return this.repairHelper.buildRepairPatch(intent, failedNode, failedResult, budgetClass)
  }

  /** 轻量 chat 计划：可选 browser 节点 + synthesize。 */
  private buildChatPlan(
    taskSummary: string,
    budgetClass: ThinkingDepth,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const browserNode = needsBrowser
      ? this.nodeFactory.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const synthNode = this.nodeFactory.createNode({
      id: 'synthesize',
      title: needsBrowser ? '整理页面结果' : '直接回答用户',
      objective: needsBrowser
        ? `基于浏览器节点结果整理答复：${taskSummary}`
        : `基于用户请求直接给出结果：${taskSummary}`,
      kind: 'synthesize',
      workerType: 'synthesizer',
      dependsOn: browserNode ? [browserNode.id] : [],
      allowedCapabilities: ['general', 'memory', 'knowledge'],
      writeScope: null,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [browserNode, synthNode].filter((node): node is PlanTaskNode => !!node),
      dependencies: browserNode ? [{ from: browserNode.id, to: synthNode.id }] : [],
      readScopes: needsBrowser ? ['conversation', 'browser'] : ['conversation'],
      writeScope: null,
      successCriteria: [
        needsBrowser
          ? '浏览器节点完成页面检查，并基于其结果回答用户。'
          : '直接回答用户问题，不生成多余执行节点。',
      ],
      approvalPoints: [],
      budgetClass,
    }
  }

  /** 架构计划：收集上下文/可选浏览器检查，然后综合输出方案。 */
  private buildArchitecturePlan(
    taskSummary: string,
    budgetClass: ThinkingDepth,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const projectTarget = this.nodeFactory.createProjectTarget(context.activeWorkspaceRoot)
    const discoverNode = this.nodeFactory.createNode({
      id: 'discover',
      title: '收集架构上下文',
      objective: `阅读相关上下文并提炼约束、组件边界与现状：${taskSummary}`,
      kind: 'discover',
      workerType: 'scout',
      allowedCapabilities: ['general', 'memory', 'knowledge', 'workspace-inspect'],
      writeScope: null,
      workspaceTarget: projectTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const browserNode = needsBrowser
      ? this.nodeFactory.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const synthNode = this.nodeFactory.createNode({
      id: 'synthesize',
      title: '输出方案',
      objective: '基于已收集上下文整理方案、取舍和后续建议。',
      kind: 'synthesize',
      workerType: 'synthesizer',
      dependsOn: [discoverNode.id, ...(browserNode ? [browserNode.id] : [])],
      allowedCapabilities: ['general', 'memory', 'knowledge'],
      writeScope: null,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [discoverNode, browserNode, synthNode].filter(
        (node): node is PlanTaskNode => !!node
      ),
      dependencies: [
        { from: discoverNode.id, to: synthNode.id },
        ...(browserNode ? [{ from: browserNode.id, to: synthNode.id }] : []),
      ],
      readScopes: needsBrowser
        ? ['conversation', 'workspace', 'browser']
        : ['conversation', 'workspace'],
      writeScope: null,
      successCriteria: ['输出可执行的方案、约束和后续步骤。'],
      approvalPoints: [],
      budgetClass,
    }
  }

  /** 代码计划：发现 -> 修改 -> 验证 -> 可选浏览器验证 -> 汇总。 */
  private buildCodingPlan(
    taskSummary: string,
    budgetClass: ThinkingDepth,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const projectTargets = this.nodeFactory.resolveProjectTargets({
      taskSummary,
      activeWorkspaceRoot: context.activeWorkspaceRoot,
      workspaceRoots: context.workspaceRoots,
    })
    if (projectTargets.length > 1) {
      // 用户任务提到多个项目时，拆成多项目并行计划。
      return this.buildMultiProjectCodingPlan(
        taskSummary,
        budgetClass,
        requiresApproval,
        needsBrowser,
        context,
        projectTargets
      )
    }

    const projectTarget =
      projectTargets[0]?.target ?? this.nodeFactory.createProjectTarget(context.activeWorkspaceRoot)
    const discoverNode = this.nodeFactory.createNode({
      id: 'discover',
      title: '理解代码上下文',
      objective: `定位相关文件、符号和改动范围：${taskSummary}`,
      kind: 'discover',
      workerType: 'scout',
      allowedCapabilities: ['general', 'memory', 'knowledge', 'workspace-inspect'],
      writeScope: null,
      workspaceTarget: projectTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const browserNode = needsBrowser
      ? this.nodeFactory.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const mutateNode = this.nodeFactory.createNode({
      id: 'mutate',
      title: '实现修改',
      objective: '在受控范围内完成代码修改，并保持改动聚焦。',
      kind: 'mutate',
      workerType: 'coder',
      dependsOn: [discoverNode.id, ...(browserNode ? [browserNode.id] : [])],
      allowedCapabilities: [
        'general',
        'memory',
        'knowledge',
        'workspace-inspect',
        'workspace-edit',
        'workspace-execute',
      ],
      writeScope: 'workspace',
      workspaceTarget: projectTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const verifyNode = this.nodeFactory.createNode({
      id: 'verify',
      title: '验证改动',
      objective: '检查改动并运行必要验证，明确给出验证状态。',
      kind: 'verify',
      workerType: 'verifier',
      dependsOn: [mutateNode.id],
      allowedCapabilities: ['general', 'workspace-inspect', 'workspace-execute'],
      writeScope: null,
      workspaceTarget: projectTarget,
      retryMaxAttempts: 1,
      replanOnFailure: true,
    })
    const browserVerifyNode =
      needsBrowser && browserNode
        ? this.nodeFactory.createBrowserVerifyNode({
            id: 'browser-verify',
            taskSummary,
            dependsOn: [verifyNode.id],
            browserSiteContext: context.browserSiteContext,
            repairWorkspaceTarget: projectTarget,
          })
        : null
    const synthNode = this.nodeFactory.createNode({
      id: 'synthesize',
      title: '整理最终答复',
      objective: '总结改动、验证情况和剩余风险，给出最终答复。',
      kind: 'synthesize',
      workerType: 'synthesizer',
      dependsOn: [browserVerifyNode?.id ?? verifyNode.id],
      allowedCapabilities: ['general', 'memory', 'knowledge'],
      writeScope: null,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [
        discoverNode,
        browserNode,
        mutateNode,
        verifyNode,
        browserVerifyNode,
        synthNode,
      ].filter((node): node is PlanTaskNode => !!node),
      dependencies: [
        { from: discoverNode.id, to: mutateNode.id },
        ...(browserNode ? [{ from: browserNode.id, to: mutateNode.id }] : []),
        { from: mutateNode.id, to: verifyNode.id },
        ...(browserVerifyNode
          ? [
              { from: verifyNode.id, to: browserVerifyNode.id },
              { from: browserVerifyNode.id, to: synthNode.id },
            ]
          : [{ from: verifyNode.id, to: synthNode.id }]),
      ],
      readScopes: needsBrowser
        ? ['conversation', 'workspace', 'browser', 'memory']
        : ['conversation', 'workspace', 'memory'],
      writeScope: 'workspace',
      successCriteria: ['完成改动并跑过必要验证，或清楚说明未通过项。'],
      approvalPoints: requiresApproval ? [mutateNode.id] : [],
      budgetClass,
    }
  }

  /** 多项目代码计划：每个项目独立 discover/mutate/verify，最后统一 synthesize。 */
  private buildMultiProjectCodingPlan(
    taskSummary: string,
    budgetClass: ThinkingDepth,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext,
    projectTargets: ProjectPlanTarget[]
  ): PlanGraphPatch {
    const browserNode = needsBrowser
      ? this.nodeFactory.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const discoverNodes = projectTargets.map((project) =>
      this.nodeFactory.createNode({
        id: `discover-${project.id}`,
        title: `理解 ${project.label} 代码上下文`,
        objective: `在 ${project.label} 中定位相关文件、符号和改动范围：${taskSummary}`,
        kind: 'discover',
        workerType: 'scout',
        allowedCapabilities: ['general', 'memory', 'knowledge', 'workspace-inspect'],
        writeScope: null,
        workspaceTarget: project.target,
        retryMaxAttempts: 1,
        replanOnFailure: false,
      })
    )
    const mutateNodes = projectTargets.map((project) =>
      this.nodeFactory.createNode({
        id: `mutate-${project.id}`,
        title: `实现 ${project.label} 修改`,
        objective: `在 ${project.label} 的受控范围内完成代码修改，并保持改动聚焦。`,
        kind: 'mutate',
        workerType: 'coder',
        dependsOn: [`discover-${project.id}`, ...(browserNode ? [browserNode.id] : [])],
        allowedCapabilities: [
          'general',
          'memory',
          'knowledge',
          'workspace-inspect',
          'workspace-edit',
          'workspace-execute',
        ],
        writeScope: 'workspace',
        workspaceTarget: project.target,
        retryMaxAttempts: 1,
        replanOnFailure: false,
      })
    )
    const verifyNodes = projectTargets.map((project) =>
      this.nodeFactory.createNode({
        id: `verify-${project.id}`,
        title: `验证 ${project.label} 改动`,
        objective: `检查 ${project.label} 的改动并运行必要验证，明确给出验证状态。`,
        kind: 'verify',
        workerType: 'verifier',
        dependsOn: [`mutate-${project.id}`],
        allowedCapabilities: ['general', 'workspace-inspect', 'workspace-execute'],
        writeScope: null,
        workspaceTarget: project.target,
        retryMaxAttempts: 1,
        replanOnFailure: true,
      })
    )
    const browserVerifyNodes =
      needsBrowser && browserNode
        ? projectTargets.map((project) =>
            this.nodeFactory.createBrowserVerifyNode({
              id: `browser-verify-${project.id}`,
              taskSummary,
              dependsOn: [`verify-${project.id}`],
              browserSiteContext: context.browserSiteContext,
              repairWorkspaceTarget: project.target,
              label: project.label,
            })
          )
        : []
    const synthNode = this.nodeFactory.createNode({
      id: 'synthesize',
      title: '整理跨项目最终答复',
      objective: '汇总各项目改动、验证情况和剩余风险，给出最终答复。',
      kind: 'synthesize',
      workerType: 'synthesizer',
      dependsOn: (browserVerifyNodes.length ? browserVerifyNodes : verifyNodes).map(
        (node) => node.id
      ),
      allowedCapabilities: ['general', 'memory', 'knowledge'],
      writeScope: null,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [
        ...discoverNodes,
        browserNode,
        ...mutateNodes,
        ...verifyNodes,
        ...browserVerifyNodes,
        synthNode,
      ].filter((node): node is PlanTaskNode => !!node),
      dependencies: [
        ...mutateNodes.flatMap((node) =>
          node.dependsOn.map((dependencyId) => ({
            from: dependencyId,
            to: node.id,
          }))
        ),
        ...verifyNodes.flatMap((node) =>
          node.dependsOn.map((dependencyId) => ({
            from: dependencyId,
            to: node.id,
          }))
        ),
        ...browserVerifyNodes.flatMap((node) =>
          node.dependsOn.map((dependencyId) => ({
            from: dependencyId,
            to: node.id,
          }))
        ),
        ...synthNode.dependsOn.map((dependencyId) => ({
          from: dependencyId,
          to: synthNode.id,
        })),
      ],
      readScopes: needsBrowser
        ? ['conversation', 'workspace', 'browser', 'memory']
        : ['conversation', 'workspace', 'memory'],
      writeScope: 'workspace',
      successCriteria: [
        `完成 ${projectTargets.map((project) => project.label).join('、')} 的改动并跑过必要验证，或清楚说明未通过项。`,
      ],
      approvalPoints: requiresApproval ? mutateNodes.map((node) => node.id) : [],
      budgetClass,
    }
  }

  /** 系统任务计划：准备上下文 -> 执行系统操作 -> 汇总。 */
  private buildSystemPlan(
    taskSummary: string,
    budgetClass: ThinkingDepth,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const prepareNode = this.nodeFactory.createNode({
      id: 'prepare',
      title: '检查系统上下文',
      objective: `检查当前系统/工作区上下文，明确执行前提：${taskSummary}`,
      kind: 'prepare',
      workerType: 'scout',
      allowedCapabilities: ['general', 'system-control', 'workspace-inspect'],
      writeScope: null,
      workspaceTarget: this.nodeFactory.createProjectTarget(context.activeWorkspaceRoot),
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const browserNode = needsBrowser
      ? this.nodeFactory.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const mutateNode = this.nodeFactory.createNode({
      id: 'mutate',
      title: '执行系统任务',
      objective: '执行受控系统操作，并在需要时请求确认。',
      kind: 'mutate',
      workerType: 'executor',
      dependsOn: [prepareNode.id, ...(browserNode ? [browserNode.id] : [])],
      allowedCapabilities: [
        'general',
        'office',
        'system-control',
        'workspace-inspect',
        'workspace-execute',
      ],
      writeScope: 'system',
      workspaceTarget: { kind: 'system' },
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const synthNode = this.nodeFactory.createNode({
      id: 'synthesize',
      title: '整理执行结果',
      objective: '总结执行结果、产物和后续建议。',
      kind: 'synthesize',
      workerType: 'synthesizer',
      dependsOn: [mutateNode.id],
      allowedCapabilities: ['general'],
      writeScope: null,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [prepareNode, browserNode, mutateNode, synthNode].filter(
        (node): node is PlanTaskNode => !!node
      ),
      dependencies: [
        { from: prepareNode.id, to: mutateNode.id },
        ...(browserNode ? [{ from: browserNode.id, to: mutateNode.id }] : []),
        { from: mutateNode.id, to: synthNode.id },
      ],
      readScopes: needsBrowser ? ['conversation', 'system', 'browser'] : ['conversation', 'system'],
      writeScope: 'system',
      successCriteria: ['系统任务完成，危险动作先经过确认。'],
      approvalPoints: requiresApproval ? [mutateNode.id] : [],
      budgetClass,
    }
  }
}

export { TeamPlanner }
export { TeamPlanner as TeamPlanBuilder }
