import type {
  PlanTaskNode,
  StructuredTaskResult,
  TaskResultArtifact,
  TeamWorkerIsolationSummary,
} from '@shared/types'

interface TeamBlackboardRecord {
  nodeId: string
  title: string
  kind: PlanTaskNode['kind']
  workerType: PlanTaskNode['workerType']
  summary: string
  artifacts: TaskResultArtifact[]
  openIssues: string[]
  verificationStatus: StructuredTaskResult['verificationStatus']
  isolation: TeamWorkerIsolationSummary
}

class TeamBlackboard {
  private readonly records: TeamBlackboardRecord[] = []

  publishNodeResult(args: {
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

  buildContextForNode(node: PlanTaskNode): string | null {
    const relevantRecords = this.records.filter(
      (record) => this.isRelevantRecord(node, record) && !this.isSupersededFailure(record)
    )
    if (!relevantRecords.length) {
      return null
    }

    return relevantRecords
      .map((record) => {
        const artifactLines = this.formatArtifacts(record.artifacts)
        const issueLine = record.openIssues.length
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

  private formatArtifacts(artifacts: TaskResultArtifact[]): string | null {
    if (!artifacts.length) {
      return null
    }

    return `  产物：${artifacts
      .map((artifact) => `${artifact.label}=${artifact.value}`)
      .join('；')}`
  }
}

export { TeamBlackboard }
