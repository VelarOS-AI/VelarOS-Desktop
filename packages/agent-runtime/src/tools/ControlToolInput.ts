const TimedToolCallToolName = 'call_tool_with_timeout'
const SerialToolChainToolName = 'call_tool_chain'
const ReflectToolCallToolName = 'tool_reflect'
const MaxTimedToolCallTimeoutMs = 10 * 60 * 1_000
const DefaultToolChainStepTimeoutMs = 60 * 1_000
const MaxToolChainSteps = 12

const ControlToolNames = new Set([
  TimedToolCallToolName,
  SerialToolChainToolName,
  ReflectToolCallToolName,
])

interface TimedToolCallInput {
  toolName: string
  args: Record<string, unknown>
  timeoutMs: number
  reason: Nullable<string>
}

type TimedToolCallParseResult =
  | { ok: true; input: TimedToolCallInput }
  | { ok: false; reason: string }

interface ToolChainStepInput {
  id: Nullable<string>
  toolName: string
  args: Record<string, unknown>
  timeoutMs: number
  reason: Nullable<string>
}

interface ToolChainInput {
  steps: ToolChainStepInput[]
  stopOnError: boolean
  defaultTimeoutMs: number
  reason: Nullable<string>
}

type ToolChainParseResult = { ok: true; input: ToolChainInput } | { ok: false; reason: string }

function parsePositiveTimeoutMs(value: unknown): Nullable<number> {
  if (!isFiniteNumber(value) || value <= 0) return null

  return Math.min(Math.floor(value), MaxTimedToolCallTimeoutMs)
}

function parseTimedToolCallInput(args: Record<string, unknown>): TimedToolCallParseResult {
  const rawToolName = args.toolName
  if (!isString(rawToolName) || rawToolName.trim().isEmpty) return { ok: false, reason: 'toolName must be a non-empty string.' }

  const rawArgs = args.args
  if (isPresent(rawArgs) && !isPlainObject(rawArgs)) return { ok: false, reason: 'args must be an object when provided.' }

  const rawTimeoutMs = args.timeoutMs
  if (!isFiniteNumber(rawTimeoutMs) || rawTimeoutMs <= 0) return { ok: false, reason: 'timeoutMs must be a positive number of milliseconds.' }

  const timeoutMs = Math.min(Math.floor(rawTimeoutMs), MaxTimedToolCallTimeoutMs)
  const rawReason = args.reason
  return {
    ok: true,
    input: {
      toolName: rawToolName.trim(),
      args: isPlainObject(rawArgs) ? { ...rawArgs } : {},
      timeoutMs,
      reason: isString(rawReason) && !rawReason.trim().isEmpty ? rawReason.trim() : null,
    },
  }
}

function parseToolChainInput(args: Record<string, unknown>): ToolChainParseResult {
  const rawDefaultTimeoutMs = args.defaultTimeoutMs
  const defaultTimeoutMs = isPresent(rawDefaultTimeoutMs)
    ? parsePositiveTimeoutMs(rawDefaultTimeoutMs)
    : DefaultToolChainStepTimeoutMs
  if (!defaultTimeoutMs) return { ok: false, reason: 'defaultTimeoutMs must be a positive number of milliseconds.' }

  const rawSteps = args.steps
  if (!isArray(rawSteps)) return { ok: false, reason: 'steps must be a non-empty array.' }
  if (rawSteps.length === 0) return { ok: false, reason: 'steps must include at least one tool call.' }
  if (rawSteps.length > MaxToolChainSteps) return {
      ok: false,
      reason: `steps cannot contain more than ${MaxToolChainSteps} tool calls.`,
    }

  const steps: ToolChainStepInput[] = []
  for (const [index, rawStep] of rawSteps.entries()) {
    if (!isPlainObject(rawStep)) return { ok: false, reason: `steps[${index}] must be an object.` }

    const step = rawStep
    const rawToolName = step.toolName
    if (!isString(rawToolName) || rawToolName.trim().isEmpty) return { ok: false, reason: `steps[${index}].toolName must be a non-empty string.` }

    const rawArgs = step.args
    if (isPresent(rawArgs) && !isPlainObject(rawArgs)) return { ok: false, reason: `steps[${index}].args must be an object when provided.` }

    const rawStepTimeoutMs = step.timeoutMs
    const timeoutMs = isPresent(rawStepTimeoutMs)
      ? parsePositiveTimeoutMs(rawStepTimeoutMs)
      : defaultTimeoutMs
    if (!timeoutMs) return {
        ok: false,
        reason: `steps[${index}].timeoutMs must be a positive number of milliseconds.`,
      }

    const rawId = step.id
    const rawReason = step.reason
    steps.push({
      id: isString(rawId) && !rawId.trim().isEmpty ? rawId.trim().slice(0, 80) : null,
      toolName: rawToolName.trim(),
      args: isPlainObject(rawArgs) ? { ...rawArgs } : {},
      timeoutMs,
      reason: isString(rawReason) && !rawReason.trim().isEmpty ? rawReason.trim() : null,
    })
  }

  const rawStopOnError = args.stopOnError
  const rawReason = args.reason
  return {
    ok: true,
    input: {
      steps,
      stopOnError: isBoolean(rawStopOnError) ? rawStopOnError : true,
      defaultTimeoutMs,
      reason: isString(rawReason) && !rawReason.trim().isEmpty ? rawReason.trim() : null,
    },
  }
}

function isControlToolName(toolName: string): boolean {
  return ControlToolNames.has(toolName)
}

export {
  MaxTimedToolCallTimeoutMs,
  ReflectToolCallToolName,
  SerialToolChainToolName,
  TimedToolCallToolName,
  isControlToolName,
  parseTimedToolCallInput,
  parseToolChainInput,
  type TimedToolCallInput,
  type ToolChainInput,
  type ToolChainStepInput,
}
