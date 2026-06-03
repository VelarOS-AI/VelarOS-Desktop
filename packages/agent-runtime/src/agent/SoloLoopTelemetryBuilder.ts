import type {
  RunProfileId,
  StreamTurnContextPayload,
  ToolSchemaTelemetryPayload,
  ToolSurfaceProfileId,
} from '@velaros/core/types'

interface SoloToolSchemaTelemetryContext {
  codingSession: {
    getToolSurfaceProfile: () => ToolSurfaceProfileId
  }
}

interface BuildSoloToolSchemaTelemetryInput<TContext extends SoloToolSchemaTelemetryContext> {
  toolContext: TContext
  allowedTools: string[]
  estimateCurrentSerializedChars?: (
    toolContext: TContext,
    allowedTools: string[]
  ) => LooseOptional<number>
  estimateBaselineSerializedChars?: (
    toolContext: TContext,
    profile: ToolSurfaceProfileId,
    allowedTools: string[]
  ) => LooseOptional<number>
}

interface BuildSoloRunProfileTelemetryInput {
  profile: RunProfileId
  reason: string
  contextWindow: Nullable<number>
  maxToolCount: Nullable<number>
  maxSystemPromptChars: Nullable<number>
  baseAllowedToolCount: number
  exposedToolCount: number
  droppedTools: string[]
  systemPromptChars: number
  skippedPromptSegments: StreamTurnContextPayload['skippedPromptSegments']
}

function buildSoloToolSchemaTelemetry<TContext extends SoloToolSchemaTelemetryContext>(
  input: BuildSoloToolSchemaTelemetryInput<TContext>
): Nullable<ToolSchemaTelemetryPayload> {
  const currentSerializedChars = input.estimateCurrentSerializedChars?.(
    input.toolContext,
    input.allowedTools
  )
  const baselineProfile: ToolSurfaceProfileId = 'direct'
  const baselineSerializedChars = input.estimateBaselineSerializedChars?.(
    input.toolContext,
    baselineProfile,
    input.allowedTools
  )

  if (!isNumber(currentSerializedChars) || !isNumber(baselineSerializedChars)) {
    return null
  }

  const savedChars = Math.max(0, baselineSerializedChars - currentSerializedChars)
  const overheadChars = Math.max(0, currentSerializedChars - baselineSerializedChars)
  const currentEstimatedTokens = Math.ceil(currentSerializedChars / 4)
  const baselineEstimatedTokens = Math.ceil(baselineSerializedChars / 4)

  return {
    currentProfile: input.toolContext.codingSession.getToolSurfaceProfile(),
    baselineProfile,
    currentSerializedChars,
    baselineSerializedChars,
    savedChars,
    overheadChars,
    savedPercent:
      baselineSerializedChars > 0
        ? Math.round((savedChars / baselineSerializedChars) * 1000) / 10
        : 0,
    currentEstimatedTokens,
    baselineEstimatedTokens,
    savedTokens: Math.max(0, baselineEstimatedTokens - currentEstimatedTokens),
  }
}

function buildSoloRunProfileTelemetry(
  input: BuildSoloRunProfileTelemetryInput
): NonNullable<StreamTurnContextPayload['runProfileTelemetry']> {
  const { skippedPromptSegments, ...telemetry } = input
  return {
    ...telemetry,
    droppedToolCount: telemetry.droppedTools.length,
    droppedTools: telemetry.droppedTools.slice(0, 40),
    promptTrimmedSegmentCount: skippedPromptSegments.filter((segment) =>
      segment.reason.includes('trimmed by run profile')
    ).length,
  }
}

export { buildSoloRunProfileTelemetry, buildSoloToolSchemaTelemetry }
export type {
  BuildSoloRunProfileTelemetryInput,
  BuildSoloToolSchemaTelemetryInput,
  SoloToolSchemaTelemetryContext,
}
