import type { OperationModuleDefinition } from '@velaros-ai/velaros/kernel'

/** 团队上下文仅装配到已登记来源会话，组织权限不进入 Person 的长期配置。 */
export interface TeamExecutionContext {
  instructions: string
  workerInstructions: string
  module: OperationModuleDefinition
}
