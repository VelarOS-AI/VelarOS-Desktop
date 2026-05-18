import type {
  PlanTaskNode,
  StructuredTaskResult,
  TaskResultArtifact,
  TeamWorkerIsolationSummary,
} from '@velaros/core/types'

interface TeamBlackboardRecord {
  /** 来源节点 id。 */
  nodeId: string
  /** 来源节点标题。 */
  title: string
  /** 来源节点类型。 */
  kind: PlanTaskNode['kind']
  /** 来源 worker 类型。 */
  workerType: PlanTaskNode['workerType']
  /** 节点摘要。 */
  summary: string
  /** 节点产物。 */
  artifacts: TaskResultArtifact[]
  /** 未解决问题。 */
  openIssues: string[]
  /** 验证状态。 */
  verificationStatus: StructuredTaskResult['verificationStatus']
  /** worker 隔离信息。 */
  isolation: TeamWorkerIsolationSummary
}

/**
 * Team 黑板。
 *
 * 节点完成后把结构化摘要发布到黑板；后续节点可读取和自己相关的上游摘要，
 * 避免每个 worker 都要重新读取全部历史或内部执行记录。
 */
class TeamBlackboard {
  /** 按完成顺序保存节点结果。 */
  private readonly records: TeamBlackboardRecord[] = []

  /** 发布节点结果。 */
  public publishNodeResult(args: {
    node: PlanTaskNode
    result: StructuredTaskResult
    isolation: TeamWorkerIsolationSummary
  }): void {
    this.records.push({
      nodeId: args.node.id,
      title: args.node.title,
      kind: args.node.kind,
      workerType: args.node.workerType,
      summary: args.result.summary,
      artifacts: args.result.artifacts,
      openIssues: args.result.openIssues,
      verificationStatus: args.result.verificationStatus,
      isolation: args.isolation,
    })
  }

  /** 为某个节点构建相关上下文。 */
  public buildContextForNode(node: PlanTaskNode): Nullable<string> {
    const relevantRecords = this.records.filter(
      (record) => this.isRelevantRecord(node, record) && !this.isSupersededFailure(record)
    )
    if (relevantRecords.isEmpty) {
      return null
    }

    return relevantRecords
      .map((record) => {
        const artifactLines = this.formatArtifacts(record.artifacts)
        const issueLine = !record.openIssues.isEmpty
          ? `  阻塞/问题：${record.openIssues.join('；')}`
          : null
        return [
          `- ${record.nodeId}（${record.title} / ${record.workerType}）：${record.summary}`,
          `  验证状态：${record.verificationStatus}`,
          artifactLines,
          issueLine,
        ]
          .filter(Boolean)
          .join('\n')
      })
      .join('\n')
  }

  /** 判断某条记录是否和当前节点相关。 */
  private isRelevantRecord(node: PlanTaskNode, record: TeamBlackboardRecord): boolean {
    if (node.dependsOn.includes(record.nodeId)) {
      return true
    }

    if (node.readScopes.includes('browser') && record.workerType === 'browser') {
      return true
    }

    if (
      node.readScopes.includes('workspace') &&
      record.isolation.workspaceTarget?.kind === 'project'
    ) {
      return true
    }

    return false
  }

  /** 如果失败验证已被后续 reverify 通过，就不再把失败记录放进上下文。 */
  private isSupersededFailure(record: TeamBlackboardRecord): boolean {
    return (
      record.verificationStatus === 'failed' &&
      this.records.some(
        (candidate) =>
          candidate.nodeId === `${record.nodeId}-reverify` &&
          candidate.verificationStatus === 'passed'
      )
    )
  }

  /** 格式化节点产物列表。 */
  private formatArtifacts(artifacts: TaskResultArtifact[]): Nullable<string> {
    if (artifacts.isEmpty) {
      return null
    }

    return `  产物：${artifacts
      .map((artifact) => `${artifact.label}=${artifact.value}`)
      .join('；')}`
  }
}

export { TeamBlackboard }
export type { TeamBlackboardRecord }
