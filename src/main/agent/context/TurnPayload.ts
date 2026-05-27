import type { ModelMessage } from 'ai'

import { isInternalFollowUpMessage, isToolCategoryAvailable } from '@velaros/agent-runtime'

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
  devEnvironmentContext: Nullable<string>
  stableCutoff: number
  promptSegments: PromptSegmentTrace[]
  skippedPromptSegments: SkippedPromptSegmentTrace[]
  recalledMemories?: StreamTurnContextPayload['recalledMemories']
  history: ModelMessage[]
  toolContext: ToolContext
  allowedTools?: string[]
  toolSchemaTelemetry?: StreamTurnContextPayload['toolSchemaTelemetry']
  runProfileTelemetry?: StreamTurnContextPayload['runProfileTelemetry']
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
    recalledMemories,
    history,
    toolContext,
    allowedTools,
    toolSchemaTelemetry,
    runProfileTelemetry,
  }: BuildTurnContextPayloadArgs): StreamTurnContextPayload {
    const availableTools = toolContext.listTools().map((tool) => tool.name)
    const visibleTools = allowedTools
      ? availableTools.filter((toolName) => allowedTools.includes(toolName))
      : availableTools
    const visibleCategorySource =
      toolContext.codingSession.getActiveToolCategories?.() ??
      toolContext.getEnabledToolCategories()
    const visibleCategories = visibleCategorySource.filter((categoryId) =>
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
      recalledMemories: recalledMemories ?? [],
      messages: history
        .filter((message) => !isInternalFollowUpMessage(message))
        .map((message) => ({
          role: message.role,
          content: this.serializeDebugContent(message.content),
        })),
      allowedTools: visibleTools,
      enabledToolCategories: visibleCategories,
      toolSchemaTelemetry: toNullable(toolSchemaTelemetry),
      runProfileTelemetry: toNullable(runProfileTelemetry),
    }
  }

  private summarizeBinaryValue(value: unknown): unknown {
    if (isString(value)) {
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
    if (isString(content)) {
      return content
    }

    if (!isArray(content)) {
      return content
    }

    return content.map((part) => {
      if (!isPresent(part) || !isObject(part)) {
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
