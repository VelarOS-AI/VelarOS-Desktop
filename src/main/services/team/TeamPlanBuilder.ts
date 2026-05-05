import type {
  BrowserSiteContext,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  StructuredTaskResult,
  TeamStrategy,
  WorkspaceRootEntry,
  WorkspaceTaskTarget,
} from '@shared/types'
import { WorkspaceTargetResolver, type ProjectPlanTarget } from './WorkspaceTargetResolver'

interface TeamPlanBuildContext {
  activeWorkspaceRoot?: string | null
  browserSiteContext?: BrowserSiteContext | null
  workspaceRoots?: WorkspaceRootEntry[]
}

class TeamPlanBuilder {
  private readonly workspaceTargetResolver = new WorkspaceTargetResolver()

  buildPlan(
    intent: IntentEnvelope,
    taskSummary: string,
    budgetClass: TeamStrategy,
    context: TeamPlanBuildContext = {}
  ): PlanGraphPatch {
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

  buildRepairPatch(
    intent: IntentEnvelope,
    failedNode: PlanTaskNode,
    failedResult: StructuredTaskResult,
    budgetClass: TeamStrategy
  ): PlanGraphPatch {
    const repairTarget = failedNode.repairWorkspaceTarget ?? failedNode.workspaceTarget
    const repairWorker = intent.workflowType === 'system-task' ? 'executor' : 'coder'
    const verifyWorker =
      failedNode.workerType === 'browser'
        ? 'browser'
        : intent.workflowType === 'system-task'
          ? 'executor'
          : 'verifier'
    const verifyWriteScope = failedNode.workerType === 'browser' ? failedNode.writeScope : null
    const repairNode = this.createNode({
      id: `${failedNode.id}-repair`,
      title: '修复验证失败',
      objective: [
        `上一轮验证未通过，请先修复问题再继续。`,
        `失败摘要：${failedResult.summary}`,
        failedResult.openIssues.length ? `已知问题：${failedResult.openIssues.join('；')}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      kind: 'mutate',
      workerType: repairWorker,
      allowedCapabilities:
        intent.workflowType === 'system-task'
          ? ['office', 'system-control', 'workspace-inspect', 'workspace-execute']
          : ['workspace-inspect', 'workspace-edit', 'workspace-execute'],
      writeScope: intent.workflowType === 'system-task' ? 'system' : 'workspace',
      workspaceTarget: repairTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const verifyNode = this.createNode({
      id: `${failedNode.id}-reverify`,
      title: '重新验证',
      objective: '在修复后重新运行必要验证，并明确说明结果。',
      kind: 'verify',
      workerType: verifyWorker,
      dependsOn: [repairNode.id],
      allowedCapabilities:
        failedNode.workerType === 'browser'
          ? failedNode.allowedCapabilities
          : intent.workflowType === 'system-task'
            ? ['system-control', 'workspace-inspect', 'workspace-execute']
            : ['workspace-inspect', 'workspace-execute'],
      writeScope: verifyWriteScope,
      workspaceTarget: failedNode.workspaceTarget,
      repairWorkspaceTarget: repairTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [repairNode, verifyNode],
      dependencies: [{ from: repairNode.id, to: verifyNode.id }],
      readScopes: ['workspace', 'verification-history'],
      writeScope: repairNode.writeScope,
      successCriteria: ['验证重新通过，或明确说明剩余阻塞。'],
      approvalPoints: [],
      budgetClass,
    }
  }

  private buildChatPlan(
    taskSummary: string,
    budgetClass: TeamStrategy,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const browserNode = needsBrowser
      ? this.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const synthNode = this.createNode({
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

  private buildArchitecturePlan(
    taskSummary: string,
    budgetClass: TeamStrategy,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const projectTarget = this.createProjectTarget(context.activeWorkspaceRoot)
    const discoverNode = this.createNode({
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
      ? this.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const synthNode = this.createNode({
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

  private buildCodingPlan(
    taskSummary: string,
    budgetClass: TeamStrategy,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const projectTargets = this.workspaceTargetResolver.resolveProjectTargets({
      taskSummary,
      activeWorkspaceRoot: context.activeWorkspaceRoot,
      workspaceRoots: context.workspaceRoots,
    })
    if (projectTargets.length > 1) {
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
      projectTargets[0]?.target ?? this.createProjectTarget(context.activeWorkspaceRoot)
    const discoverNode = this.createNode({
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
      ? this.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const mutateNode = this.createNode({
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
    const verifyNode = this.createNode({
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
        ? this.createBrowserVerifyNode({
            id: 'browser-verify',
            taskSummary,
            dependsOn: [verifyNode.id],
            browserSiteContext: context.browserSiteContext,
            repairWorkspaceTarget: projectTarget,
          })
        : null
    const synthNode = this.createNode({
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

  private buildMultiProjectCodingPlan(
    taskSummary: string,
    budgetClass: TeamStrategy,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext,
    projectTargets: ProjectPlanTarget[]
  ): PlanGraphPatch {
    const browserNode = needsBrowser
      ? this.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const discoverNodes = projectTargets.map((project) =>
      this.createNode({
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
      this.createNode({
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
      this.createNode({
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
            this.createBrowserVerifyNode({
              id: `browser-verify-${project.id}`,
              taskSummary,
              dependsOn: [`verify-${project.id}`],
              browserSiteContext: context.browserSiteContext,
              repairWorkspaceTarget: project.target,
              label: project.label,
            })
          )
        : []
    const synthNode = this.createNode({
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

  private buildSystemPlan(
    taskSummary: string,
    budgetClass: TeamStrategy,
    requiresApproval: boolean,
    needsBrowser: boolean,
    context: TeamPlanBuildContext
  ): PlanGraphPatch {
    const prepareNode = this.createNode({
      id: 'prepare',
      title: '检查系统上下文',
      objective: `检查当前系统/工作区上下文，明确执行前提：${taskSummary}`,
      kind: 'prepare',
      workerType: 'scout',
      allowedCapabilities: ['general', 'system-control', 'workspace-inspect'],
      writeScope: null,
      workspaceTarget: this.createProjectTarget(context.activeWorkspaceRoot),
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const browserNode = needsBrowser
      ? this.createBrowserNode(taskSummary, context.browserSiteContext)
      : null
    const mutateNode = this.createNode({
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
    const synthNode = this.createNode({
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

  private createNode(input: {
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

  private createProjectTarget(rootPath: string | null | undefined): WorkspaceTaskTarget {
    return this.workspaceTargetResolver.createProjectTarget(rootPath)
  }

  private createBrowserNode(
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

  private createBrowserVerifyNode(input: {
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

export { TeamPlanBuilder }
