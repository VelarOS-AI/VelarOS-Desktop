import type { ModelMessage } from 'ai'

import { isToolCategoryAvailable } from '@velaros/agent-runtime'

import type {
  PromptSegmentTrace,
  SkippedPromptSegmentTrace,
  StreamTurnContextPayload,
} from '@shared/types'

import type { ToolContext } from '../../tools/ToolTypes'
import type { AgentRoleResolution } from '../AgentRoleEngine'

interface BuildTurnContextPayloadArgs {
  turn: number
  roleResolution: AgentRoleResolution
  roleRuntimeModel: StreamTurnContextPayload['roleRuntimeModel']
  systemPrompt: string
  devEnvironmentContext: string | null
  stableCutoff: number
  promptSegments: PromptSegmentTrace[]
  skippedPromptSegments: SkippedPromptSegmentTrace[]
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools: string[] | undefined
}

class TurnPayload {
  public build({
    turn,
    roleResolution,
    roleRuntimeModel,
    systemPrompt,
    devEnvironmentContext,
    stableCutoff,
    promptSegments,
    skippedPromptSegments,
    history,
    toolContext,
    allowedTools,
  }: BuildTurnContextPayloadArgs): StreamTurnContextPayload {
    const availableTools = toolContext.listTools().map((tool) => tool.name)
    const visibleTools = allowedTools
      ? availableTools.filter((toolName) => allowedTools.includes(toolName))
      : availableTools
    const visibleCategories = toolContext.getEnabledToolCategories().filter((categoryId) =>
      isToolCategoryAvailable(categoryId, {
        roleId: roleResolution.id,
        browserModeActive: toolContext.isBrowserModeActive(),
        hasWorkspaceRoot: toolContext.hasWorkspaceRoot(),
      })
    )

    return {
      kind: 'turn-context',
      turn,
      roleId: roleResolution.id,
      roleLabel: roleResolution.label,
      roleDescription: roleResolution.description,
      workflowType: roleResolution.workflowType,
      roleExpectedOutput: roleResolution.contract.expectedOutputKind,
      roleSkillMarkdown: roleResolution.skillMarkdown,
      roleRouteNote: roleResolution.routeNote,
      roleRuntimeModel,
      systemPrompt,
      devEnvironmentContext,
      stableCutoff,
      promptSegments,
      skippedPromptSegments,
      messages: history.map((message) => ({
        role: message.role,
        content: this.serializeDebugContent(message.content),
      })),
      allowedTools: visibleTools,
      enabledToolCategories: visibleCategories,
    }
  }

  private summarizeBinaryValue(value: unknown): unknown {
    if (typeof value === 'string') {
      return `[base64 ${Math.ceil((value.length * 3) / 4)} bytes]`
    }

    if (value instanceof URL) {
      return value.toString()
    }

    if (value instanceof ArrayBuffer) {
      return `[binary ${value.byteLength} bytes]`
    }

    if (ArrayBuffer.isView(value)) {
      return `[binary ${value.byteLength} bytes]`
    }

    return value
  }

  private serializeDebugContent(content: ModelMessage['content']): unknown {
    if (typeof content === 'string') {
      return content
    }

    if (!Array.isArray(content)) {
      return content
    }

    return content.map((part) => {
      if (typeof part !== 'object' || part === null) {
        return part
      }

      if (Reflect.get(part, 'type') === 'image' && Reflect.has(part, 'image')) {
        return {
          ...part,
          image: this.summarizeBinaryValue(Reflect.get(part, 'image')),
        }
      }

      if (Reflect.get(part, 'type') === 'file' && Reflect.has(part, 'data')) {
        return {
          ...part,
          data: this.summarizeBinaryValue(Reflect.get(part, 'data')),
        }
      }

      return JSON.parse(JSON.stringify(part))
    })
  }
}

export { TurnPayload }
export type { BuildTurnContextPayloadArgs }
export { TurnPayload as AgentTurnContextPayloadBuilder }
