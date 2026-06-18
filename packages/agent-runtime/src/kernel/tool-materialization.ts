import type { AgentEvent, StreamToolResultEffects } from '@velaros/core/types'

import { resolveToolResultMeta } from '../tools/result-effects'

import type { KernelStoredToolOutput, KernelToolOutputStore } from './tool-output-store'

export interface KernelToolResultMaterializerOptions {
  outputStore?: LooseOptional<KernelToolOutputStore>
}

export interface MaterializeKernelToolResultInput {
  sessionId?: LooseOptional<string>
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  result: unknown
  error?: LooseOptional<string>
}

export interface MaterializedKernelToolResult {
  displayResult: unknown
  modelResult: unknown
  effects: StreamToolResultEffects
  notices: Array<Extract<AgentEvent, { type: 'notice' }>>
  storedOutput: Nullable<KernelStoredToolOutput>
}

export class KernelToolResultMaterializer {
  public constructor(private readonly options: KernelToolResultMaterializerOptions = {}) {}

  public async materialize(
    input: MaterializeKernelToolResultInput
  ): Promise<MaterializedKernelToolResult> {
    const meta = resolveToolResultMeta(input.toolName, input.result, toOptional(input.error))
    if (!this.options.outputStore)
      return {
        displayResult: meta.cleanResult,
        modelResult: meta.cleanResult,
        effects: meta.effects,
        notices: meta.notices,
        storedOutput: null,
      }

    const projected = await this.options.outputStore.project({
      sessionId: input.sessionId,
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      output: meta.cleanResult,
    })

    return {
      displayResult: meta.cleanResult,
      modelResult: projected.output,
      effects: meta.effects,
      notices: meta.notices,
      storedOutput: projected.stored,
    }
  }
}
