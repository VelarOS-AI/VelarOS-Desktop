export type ReasoningLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

/** Product-owned execution phase and worker identifiers. */
export type TeamExecutionPhase = string

export interface PlanTaskContract {
  inputs: string[]
  expectedOutputs: string[]
  dependencies: string[]
  artifactSchema: string
  summaryPrompt: string
}

export interface PlanTaskDagContract extends PlanTaskContract {
  nodeId: string
  dependencySummaries: Array<{
    nodeId: string
    summary: string
  }>
  latestSummary?: LooseOptional<string>
}
