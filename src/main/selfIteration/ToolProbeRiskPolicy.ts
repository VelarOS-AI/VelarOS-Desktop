import type {
  SelfIterationSupervisorProbeToolRequest,
  SelfIterationSupervisorRuntimeContextRequest,
  ToolCapabilitySchema,
  ToolCategoryId,
  ToolPermission,
} from '@shared/types'

interface ToolProbeRiskAssessment {
  riskLevel: 'low' | 'high'
  reasons: string[]
}

const HighRiskPermissions = new Set<ToolPermission>([
  'process:exec:unsafe',
  'system:app',
  'input:control',
])
const HighRiskWriteScopes = new Set(['system', 'any'])
const DangerousShellPattern =
  /(?:^|[\s;&|])(?:rm\s+-rf|git\s+(?:reset|clean|checkout)\b|sudo\b|chmod\b|chown\b|mkfs\b|dd\b|kill(?:all)?\b|find\b[^;&|]*\s-delete\b)/

function shouldAllowHighRiskToolProbe(
  request: SelfIterationSupervisorProbeToolRequest | SelfIterationSupervisorRuntimeContextRequest
): boolean {
  const allowHighRisk = !!(request as { allowHighRisk?: boolean }).allowHighRisk
  return (
    request.permissionProfile?.approvalMode === 'full-access' &&
    (Boolean(allowHighRisk) || Boolean(request.permissionProfile.allowHighRiskTools))
  )
}

function isHighRiskCapability(capabilities: LooseOptional<ToolCapabilitySchema>): boolean {
  if (!capabilities) {
    return false
  }

  if (capabilities.process?.execution === 'dangerous' || capabilities.filesystem?.write === 'any') {
    return true
  }

  return (capabilities.writeScopes ?? []).some((scope) => HighRiskWriteScopes.has(scope))
}

function isDangerousShellProbe(toolName: string, args: Record<string, any>): boolean {
  if (toolName !== 'run_command') {
    return false
  }

  const command = args.command
  return isString(command) && DangerousShellPattern.test(command.trim())
}

function assessToolProbeRisk(input: {
  toolName: string
  args: Record<string, any>
  capabilities: LooseOptional<ToolCapabilitySchema>
  permissions: ToolPermission[]
  categoryId: Nullable<ToolCategoryId>
}): ToolProbeRiskAssessment {
  const reasons: string[] = []
  if (input.categoryId === 'system-control') {
    reasons.push('system-control category')
  }
  input.permissions
    .filter((permission) => HighRiskPermissions.has(permission))
    .forEach((permission) => reasons.push(`permission:${permission}`))
  if (isHighRiskCapability(input.capabilities)) {
    reasons.push('high-risk capability schema')
  }
  if (isDangerousShellProbe(input.toolName, input.args)) {
    reasons.push('dangerous shell command')
  }

  return {
    riskLevel: reasons.isEmpty ? 'low' : 'high',
    reasons,
  }
}

function resolveToolProbePreflightError(input: {
  toolName: string
  descriptorFound: boolean
  visible: boolean
  risk: ToolProbeRiskAssessment
  allowHighRisk: boolean
}): Nullable<string> {
  if (!input.descriptorFound) {
    return `没有找到内部工具：${input.toolName}`
  }
  if (!input.visible) {
    return `当前会话配置下内部 AI 不可见该工具：${input.toolName}`
  }
  if (input.risk.riskLevel === 'high' && !input.allowHighRisk) {
    return [
      `Tool probe blocked high-risk tool: ${input.toolName}.`,
      `Reasons: ${input.risk.reasons.join(', ') || 'high-risk operation'}.`,
      'Pass a full-access permission profile and allowHighRisk=true only when this probe is intentional.',
    ].join(' ')
  }

  return null
}

function isBlockedToolProbeError(error: Nullable<string>): boolean {
  if (!error) {
    return false
  }

  return /permission|权限|确认|不可使用|不可见|not available|blocked/i.test(error)
}

export {
  assessToolProbeRisk,
  isBlockedToolProbeError,
  resolveToolProbePreflightError,
  shouldAllowHighRiskToolProbe,
}
export type { ToolProbeRiskAssessment }
