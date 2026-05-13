import type { IntentEnvelope, PlanTaskNode, TeamStrategy } from '@velaros/core/types'
import type { TeamBlackboard } from './Blackboard'

interface TeamWorkerInstructionResult {
  result: {
    summary: string
  }
}

/** 把计划节点和上下文转换成 worker 可执行的自然语言指令。 */
class WorkerInstructions {
  /** 为高风险节点生成用户确认卡片文案。 */
  buildPlanNodeApprovalMessage(
    nodes: PlanTaskNode | PlanTaskNode[],
    intent: IntentEnvelope,
    taskSummary: string
  ): string {
    const approvalNodes = Array.isArray(nodes) ? nodes : [nodes]
    const nodeLines = approvalNodes.map((node) =>
      [
        `节点：${node.title}`,
        `目标：${node.objective}`,
        `可写范围：${node.writeScope ?? '无'}`,
        `目标工作区：${this.formatWorkspaceTarget(node)}`,
        `授权工具分类：${node.allowedCapabilities.join(', ') || '无'}`,
      ].join('\n')
    )
    return [
      '团队执行需要确认高风险节点。',
      `任务：${taskSummary}`,
      `工作流类型：${intent.workflowType}`,
      `风险等级：${intent.riskLevel}`,
      ...nodeLines,
      '同意后将继续执行该节点；拒绝时本次团队执行会停止。',
    ].join('\n')
  }

  /** 构建单个 worker 节点的完整任务指令。 */
  buildNodeInstruction(
    node: PlanTaskNode,
    intent: IntentEnvelope,
    taskSummary: string,
    results: ReadonlyMap<string, TeamWorkerInstructionResult>,
    strategy: TeamStrategy,
    blackboard: TeamBlackboard
  ): string {
    // 上游依赖结果以摘要形式传入，避免 worker 读取不必要内部状态。
    const upstreamContext = node.dependsOn
      .map((dependencyId) => results.get(dependencyId))
      .filter((result): result is TeamWorkerInstructionResult => !!result)
      .map((result) => `- ${result.result.summary}`)
      .join('\n')

    return [
      '你正在团队代理的本地调度器中执行一个受约束工作节点。',
      `当前策略：${this.describeStrategy(strategy)}`,
      `工作流类型：${intent.workflowType}`,
      `节点标题：${node.title}`,
      `节点类型：${node.kind}`,
      `目标：${node.objective}`,
      `原始任务：${taskSummary}`,
      upstreamContext ? `已完成节点摘要：\n${upstreamContext}` : null,
      this.buildSharedContextInstruction(node, blackboard),
      `隔离边界：\n${this.buildIsolationInstruction(node)}`,
      `策略要求：\n${this.buildStrategyInstruction(strategy, node.kind)}`,
      `节点重点：\n${this.buildNodeFocusInstruction(node.kind)}`,
      '要求：只在授权能力范围内完成当前节点，不要扩展边界，也不要派生新的子代理。',
      node.kind === 'verify' ? '请优先检查改动并运行必要验证，明确给出验证状态。' : null,
      node.kind === 'synthesize'
        ? '请输出给最终用户看的答复，包含结果、验证状态和剩余风险。'
        : '请输出简洁的节点结果摘要，并说明关键产物或阻塞点。',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  /** 没有 synthesize 节点结果时，根据已有节点结果生成兜底答复。 */
  buildFallbackResponse(
    intent: IntentEnvelope,
    results: ReadonlyMap<string, TeamWorkerInstructionResult>
  ): string {
    if (!results.size) {
      return intent.workflowType === 'chat' ? '已完成请求。' : '任务已完成。'
    }

    return [...results.values()]
      .map((result) => result.result.summary.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim()
  }

  /** 从黑板取与当前节点相关的共享上下文。 */
  private buildSharedContextInstruction(
    node: PlanTaskNode,
    blackboard: TeamBlackboard
  ): string | null {
    const sharedContext = blackboard.buildContextForNode(node)
    return sharedContext
      ? [
          '共享线程上下文：',
          sharedContext,
          '如果需要其他 worker 继续补充信息，请在节点结果中写出明确请求、目标节点类型和所需产物。',
        ].join('\n')
      : null
  }

  /** 生成 worker 隔离边界说明，强调工具/读写范围。 */
  private buildIsolationInstruction(node: PlanTaskNode): string {
    return [
      `- 授权工具分类：${node.allowedCapabilities.join(', ') || '无'}`,
      `- 可读范围：${node.readScopes.join(', ') || '无'}`,
      `- 可写范围：${node.writeScope ?? '无；本节点不应修改工作区或系统状态'}`,
      `- 目标工作区：${this.formatWorkspaceTarget(node)}`,
      '- 你的运行上下文与其他 worker 隔离；只输出当前节点产物，不依赖未授权的共享临时状态。',
      node.writeScope
        ? '- 如果修改文件或执行会产生副作用的操作，必须保持在上述写入范围内，并在结果中列出改动路径。'
        : '- 如果发现必须写入才能继续，停止并把阻塞点写入节点结果，不要绕过边界。',
    ].join('\n')
  }

  /** 格式化节点目标工作区。 */
  private formatWorkspaceTarget(node: PlanTaskNode): string {
    const target = node.workspaceTarget
    if (!target) {
      return '继承当前节点会话'
    }

    switch (target.kind) {
      case 'project':
        return target.rootPath ? `项目工作区 ${target.rootPath}` : '当前项目工作区'
      case 'session':
        return target.rootPath ? `session 工区 ${target.rootPath}` : 'session 工区'
      case 'browser-site':
        return target.browserUrl ? `浏览器页面 ${target.browserUrl}` : '当前可见浏览器页面'
      case 'system':
        return '系统环境'
    }
  }

  /** Team 策略中文说明。 */
  private describeStrategy(strategy: TeamStrategy): string {
    switch (strategy) {
      case 'fast':
        return '快'
      case 'deep':
        return '深入'
      default:
        return '均衡'
    }
  }

  /** 根据 fast/balanced/deep 生成不同执行策略提示。 */
  private buildStrategyInstruction(strategy: TeamStrategy, nodeKind: PlanTaskNode['kind']): string {
    switch (strategy) {
      case 'fast':
        return [
          '- 只收集完成当前节点所需的最小上下文，避免横向扩散。',
          '- 默认选择最快的可交付路径；若存在多个可行方案，只保留最直接的一条。',
          '- 遇到局部不确定性时先做合理假设并继续，不要为了次要疑问停住。',
          nodeKind === 'verify'
            ? '- 验证优先跑最高信号、最低成本的检查，先确认主路径是否成立。'
            : '- 输出保持短平快，聚焦当前节点结果，不展开冗长背景。',
        ].join('\n')
      case 'deep':
        return [
          '- 在落定方案前主动扩大上下文，检查上下游约束、隐藏依赖和潜在副作用。',
          '- 对初始判断保持怀疑，必要时比较多个方案并说明为什么取舍。',
          '- 更偏向正确性、鲁棒性和长期可维护性，而不是最小编辑量。',
          nodeKind === 'verify'
            ? '- 验证尽量覆盖主路径、边界条件和高风险回归点，剩余不确定性要明确指出。'
            : '- 输出要保留关键依据、权衡和风险，不要只给结论。',
        ].join('\n')
      default:
        return [
          '- 先补足避免明显误判所需的上下文，但不要做无边界调研。',
          '- 在速度、正确性和改动范围之间做稳妥折中。',
          '- 只有当取舍会影响结果时才展开方案比较，其余情况下直接推进。',
          nodeKind === 'verify'
            ? '- 验证覆盖核心路径和直接受影响模块，并说明仍未覆盖的部分。'
            : '- 输出兼顾结论和必要依据，让下一节点可以直接接续。',
        ].join('\n')
    }
  }

  /** 根据节点类型生成当前节点重点。 */
  private buildNodeFocusInstruction(nodeKind: PlanTaskNode['kind']): string {
    switch (nodeKind) {
      case 'discover':
        return [
          '- 先定位最相关的文件、接口、命令或上下文来源。',
          '- 摘要要能直接支撑后续执行节点，不要只罗列观察。',
        ].join('\n')
      case 'prepare':
        return [
          '- 优先准备后续节点真正需要的输入、环境或前置条件。',
          '- 如果发现阻塞，明确指出阻塞点和最小化解法。',
        ].join('\n')
      case 'mutate':
        return [
          '- 改动保持在授权范围内，优先解决根因并控制影响面。',
          '- 如果需要执行命令、编辑文件或生成产物，确保每一步都服务于当前目标。',
        ].join('\n')
      case 'verify':
        return [
          '- 先判断最有价值的检查项，再按信号强度组织验证顺序。',
          '- 结论必须明确区分已验证、未验证和验证失败三类状态。',
        ].join('\n')
      default:
        return [
          '- 整合前序节点结果，给出对最终用户可直接消费的结论。',
          '- 明确结果、验证状态和剩余风险，避免把内部过程原样倾倒给用户。',
        ].join('\n')
    }
  }
}

export { WorkerInstructions }
export { WorkerInstructions as TeamNodeInstructionBuilder }
export type { TeamWorkerInstructionResult }
