import { isEmpty, isPlainObject,toOptional } from '@velaros/core'
import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import type { AgentEvent, StreamToolResultEffects } from '@velaros/core/types'

import { resolveToolResultMeta } from '../tools/result-effects'

import type { KernelStoredToolOutput, KernelToolOutputStore } from './tool-output-store'
import { collectWorkspaceReadLocalInstructions } from './workspace-local-instructions'

export interface KernelToolResultMaterializerOptions {
  outputStore?: LooseOptional<KernelToolOutputStore>
}

export interface MaterializeKernelToolResultInput {
  sessionId?: LooseOptional<string>
  localInstructionClaimScope?: LooseOptional<string>
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
  result: unknown
  error?: LooseOptional<string>
  /** 工具声明 outputInline：跳过 page-out，输出始终内联（不卸载为 payload 引用）。 */
  keepOutputInline?: boolean
}

export interface MaterializedKernelToolResult {
  displayResult: unknown
  modelResult: unknown
  effects: StreamToolResultEffects
  notices: Array<Extract<AgentEvent, { type: 'notice' }>>
  storedOutput: Nullable<KernelStoredToolOutput>
}

export class KernelToolResultMaterializer {
  private readonly localInstructionClaimsByScope = new Map<string, Set<string>>()

  public constructor(private readonly options: KernelToolResultMaterializerOptions = {}) {}

  public async materialize(
    input: MaterializeKernelToolResultInput
  ): Promise<MaterializedKernelToolResult> {
    const meta = resolveToolResultMeta(input.toolName, input.result, toOptional(input.error))
    // outputInline 工具：跳过整个 page-out 存储，输出原样内联给模型。
    if (!this.options.outputStore || input.keepOutputInline)
      return {
        displayResult: meta.cleanResult,
        modelResult: await this.attachLocalWorkspaceInstructions(input, meta.cleanResult),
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
      modelResult: await this.attachLocalWorkspaceInstructions(input, projected.output, meta.cleanResult),
      effects: meta.effects,
      notices: meta.notices,
      storedOutput: projected.stored,
    }
  }

  private async attachLocalWorkspaceInstructions(
    input: MaterializeKernelToolResultInput,
    modelResult: unknown,
    displayResult: unknown = modelResult
  ): Promise<unknown> {
    if (input.error || input.toolName !== WorkspaceKernelToolNames.read) return modelResult

    const claims = this.localInstructionClaimsFor(input.sessionId, input.localInstructionClaimScope)
    const localInstructions = await collectWorkspaceReadLocalInstructions(displayResult, claims)
    if (isEmpty(localInstructions)) return modelResult

    localInstructions.forEach((instruction) => claims.add(instruction.path))
    if (isRecord(modelResult)) return { ...modelResult, localInstructions }
    return { result: modelResult, localInstructions }
  }

  private localInstructionClaimsFor(
    sessionId: LooseOptional<string>,
    scope: LooseOptional<string>
  ): Set<string> {
    const sessionKey = sessionId?.trim() || 'default'
    const scopeKey = scope?.trim()
    const key = scopeKey ? `${sessionKey}\u0000${scopeKey}` : sessionKey
    let claims = this.localInstructionClaimsByScope.get(key)
    if (!claims) {
      claims = new Set<string>()
      this.localInstructionClaimsByScope.set(key, claims)
    }
    return claims
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}
