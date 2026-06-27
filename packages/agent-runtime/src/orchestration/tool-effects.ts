import { getToolOrchestrationMetadata } from '@velaros/core/constants/toolMetadataCatalog'
import {
  WorkspaceDiscoveryToolNames,
  WorkspaceKernelToolNames,
} from '@velaros/core/constants/workspaceToolNames'
import type { ToolCapabilitySchema, ToolCategoryId } from '@velaros/core/types'

import type {
  OrchestratorPolicyTool,
  OrchestratorPolicyToolContext,
  OrchestratorRuntimeSnapshot,
  ToolEffectDescriptor,
} from './types'

const WorkspaceInspectionToolNames = new Set<string>([
  WorkspaceKernelToolNames.read,
  ...WorkspaceDiscoveryToolNames,
])

export interface ResolveToolEffectInput {
  toolName: string
  tool: OrchestratorPolicyTool
  args: Record<string, unknown>
  ctx: OrchestratorPolicyToolContext
  categoryId?: LooseOptional<ToolCategoryId>
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
}

export interface PhaseToolDecision {
  allowed: boolean
  reason: string
}

export function resolveToolEffect(input: ResolveToolEffectInput): ToolEffectDescriptor {
  const customDescriptor = input.tool.resolveToolEffect?.(input.args, input.ctx)
  if (customDescriptor) return customDescriptor

  const capabilityEffect = resolveCapabilityEffect(input.tool.capabilities, input.args)
  if (capabilityEffect) return capabilityEffect

  const workspaceEffect = resolveWorkspaceEffect(input.toolName, input.args)
  if (workspaceEffect) return workspaceEffect
  const permissions = input.tool.permissions ?? []

  switch (input.categoryId) {
    case 'general':
      return {
        effectKind: 'plan',
        reason: 'general orchestration helper',
        phaseHints: ['Discovery', 'Synthesis'],
      }
    case 'browser':
      return {
        effectKind: 'browser',
        canReadArbitrarySource: true,
        reason: 'browser interaction',
        phaseHints: ['Discovery'],
      }
    default:
      break
  }

  if (permissions.includes('memory:write')) return {
      effectKind: 'memory',
      memoryAccess: 'write',
      reason: 'memory write',
      phaseHints: ['Synthesis'],
    }

  if (permissions.includes('memory:read')) return {
      effectKind: 'memory',
      memoryAccess: 'read',
      reason: 'memory read',
      phaseHints: ['Discovery', 'Replay'],
    }

  if (
    permissions.includes('screen:capture') ||
    permissions.includes('window:track') ||
    permissions.includes('input:control')
  ) return {
      effectKind: 'browser',
      canReadArbitrarySource: true,
      canMutateWorkspace: permissions.includes('input:control'),
      reason: 'UI/browser capability',
      phaseHints: ['Discovery'],
    }

  if (permissions.includes('process:exec') || permissions.includes('process:exec:unsafe')) return {
      effectKind: 'execute',
      reason: 'process execution',
      phaseHints: ['Verify'],
    }

  if (permissions.includes('fs:write')) return {
      effectKind: 'write',
      canReadArbitrarySource: permissions.includes('fs:read'),
      canMutateWorkspace: true,
      nonTransactionalWorkspaceWrite: input.categoryId === 'workspace-edit',
      reason: 'workspace write',
      phaseHints: ['Mutate'],
    }

  return {
    effectKind: 'read',
    canReadArbitrarySource: permissions.includes('fs:read'),
    reason: 'read-only capability',
    phaseHints: ['Discovery', 'Replay'],
  }
}

function resolveCapabilityEffect(
  capabilities: ToolCapabilitySchema | undefined,
  args: Record<string, unknown>
): Nullable<ToolEffectDescriptor> {
  if (!capabilities) return null

  const transactionIds = extractCapabilityTransactionIds(capabilities, args)
  const workspaceMutation = capabilities.workspace?.mutation ?? 'none'
  const transactionScoped = optionalWhenLazy((hasTransactionCapability(capabilities)), () => !transactionIds.isEmpty)
  const preApplyValidation =
    workspaceMutation === 'transaction-validate' &&
    transactionScoped &&
    capabilities.transaction?.preApplyValidationWhenScoped &&
    !hasPathScope(args)
  const effectKind = preApplyValidation ? 'transaction_inspect' : capabilities.effectKind

  return {
    effectKind,
    memoryAccess: capabilities.memoryAccess,
    canReadArbitrarySource: resolveCapabilityArbitraryRead(
      capabilities,
      transactionIds,
      workspaceMutation
    ),
    canMutateWorkspace: resolveCapabilityWorkspaceMutation(capabilities, workspaceMutation),
    transactionScoped,
    scopedTransactionIds: optionalWhen((!transactionIds.isEmpty), transactionIds),
    preApplyValidation,
    nonTransactionalWorkspaceWrite: workspaceMutation === 'non-transactional',
    disabledInOrchestrator:
      capabilities.disabledInOrchestrator || workspaceMutation === 'transaction-batch',
    phaseHints: optionalWhenLazy(capabilities.phaseHints, () => [...capabilities.phaseHints!]),
    reason: capabilities.reason ?? describeCapabilityReason(capabilities),
  }
}

function resolveCapabilityArbitraryRead(
  capabilities: ToolCapabilitySchema,
  transactionIds: string[],
  workspaceMutation: string
): boolean {
  if (isBoolean(capabilities.canReadArbitrarySource)) return capabilities.canReadArbitrarySource

  if (
    capabilities.filesystem?.read === 'any' ||
    capabilities.readScopes?.includes('any') ||
    capabilities.workspace?.arbitraryRead
  ) return true

  if (
    capabilities.effectKind === 'transaction_inspect' &&
    (workspaceMutation === 'transaction-inspect' || workspaceMutation === 'transaction-validate')
  ) return transactionIds.isEmpty

  return false
}

function resolveCapabilityWorkspaceMutation(
  capabilities: ToolCapabilitySchema,
  workspaceMutation: string
): boolean {
  if (isBoolean(capabilities.canMutateWorkspace)) return capabilities.canMutateWorkspace

  if (
    capabilities.filesystem?.write === 'workspace' ||
    capabilities.filesystem?.write === 'any' ||
    capabilities.writeScopes?.includes('workspace') ||
    capabilities.writeScopes?.includes('any')
  ) return true

  return (
    workspaceMutation === 'transaction-amend' ||
    workspaceMutation === 'transaction-commit' ||
    workspaceMutation === 'transaction-apply' ||
    workspaceMutation === 'transaction-rollback' ||
    workspaceMutation === 'transaction-batch' ||
    workspaceMutation === 'non-transactional' ||
    workspaceMutation === 'command-dependent'
  )
}

function hasTransactionCapability(capabilities: ToolCapabilitySchema): boolean {
  const scopeFields = capabilities.transaction?.scopeFields
  return Boolean(scopeFields && !scopeFields.isEmpty)
}

function extractCapabilityTransactionIds(
  capabilities: ToolCapabilitySchema,
  args: Record<string, unknown>
): string[] {
  const fields = capabilities.transaction?.scopeFields
  if (!fields?.length) return []

  const transactionIds = new Set<string>()
  for (const field of fields) {
    addString(transactionIds, args[field])
    addStringArray(transactionIds, args[field])
  }
  return [...transactionIds]
}

function hasPathScope(args: Record<string, unknown>): boolean {
  return hasNonBlankPathValue(args.path) || hasNonBlankPathArray(args.paths)
}

function hasNonBlankPathValue(value: unknown): boolean {
  return isNonBlankString(value) || hasNonBlankPathArray(value)
}

function hasNonBlankPathArray(value: unknown): boolean {
  return isArray(value) && value.some((path) => isNonBlankString(path))
}

function describeCapabilityReason(capabilities: ToolCapabilitySchema): string {
  const workspaceMutation = capabilities.workspace?.mutation
  if (workspaceMutation && workspaceMutation !== 'none') return `declared workspace capability: ${workspaceMutation}`

  return `declared ${capabilities.effectKind} capability`
}

export function allowToolInPhase(input: {
  toolName: string
  effect: ToolEffectDescriptor
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
}): PhaseToolDecision {
  const snapshot = input.snapshot
  if (!snapshot || snapshot.mode === 'off') return {
      allowed: true,
      reason: 'orchestrator mode is off',
    }

  if (
    snapshot.status === 'paused' ||
    snapshot.status === 'failed' ||
    snapshot.status === 'completed'
  ) return {
      allowed: false,
      reason: `orchestrator status is ${snapshot.status}`,
    }

  const effect = input.effect
  const orchestration = getToolOrchestrationMetadata(input.toolName)
  if (effect.disabledInOrchestrator || orchestration?.disabledInOrchestrator) return {
      allowed: false,
      reason: 'batch or disabled capability is not available in orchestrator mode',
    }

  if (effect.nonTransactionalWorkspaceWrite) return {
      allowed: false,
      reason: 'workspace writes must go through workspace transactions',
    }

  switch (snapshot.phase) {
    case 'Discovery':
      return allowDiscovery(effect)
    case 'Replay':
      return allowReplay(effect)
    case 'Mutate':
      return allowMutate(input.toolName, effect)
    case 'Verify':
      return allowVerify(effect)
    case 'Synthesis':
      return allowSynthesis(effect)
    default:
      return {
        allowed: false,
        reason: `unknown orchestrator phase ${(snapshot as { phase: string }).phase}`,
      }
  }
}

export function isOrchestratorPolicyActive(
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
): boolean {
  return snapshot?.mode === 'on'
}

export function formatOrchestratorDenial(input: {
  toolName: string
  snapshot: OrchestratorRuntimeSnapshot
  decision: PhaseToolDecision
}): string {
  return [
    `Orchestrator policy denied tool "${input.toolName}" in phase ${input.snapshot.phase}.`,
    input.decision.reason,
  ].join(' ')
}

function allowDiscovery(effect: ToolEffectDescriptor): PhaseToolDecision {
  if (
    effect.effectKind === 'read' ||
    effect.effectKind === 'browser' ||
    effect.effectKind === 'plan'
  ) return { allowed: true, reason: 'read/discovery capability is allowed' }
  if (effect.effectKind === 'memory' && effect.memoryAccess === 'read') return { allowed: true, reason: 'memory read is allowed during discovery' }
  return {
    allowed: false,
    reason: `effect ${effect.effectKind} is not allowed during Discovery`,
  }
}

function allowReplay(effect: ToolEffectDescriptor): PhaseToolDecision {
  if (effect.effectKind === 'read' && !effect.canMutateWorkspace) return { allowed: true, reason: 'read-only replay capability is allowed' }
  if (effect.effectKind === 'memory' && effect.memoryAccess === 'read') return { allowed: true, reason: 'memory read is allowed during replay' }
  return {
    allowed: false,
    reason: `effect ${effect.effectKind} is not allowed during Replay`,
  }
}

function allowMutate(toolName: string, effect: ToolEffectDescriptor): PhaseToolDecision {
  if (getToolOrchestrationMetadata(toolName)?.transactionWrite) return { allowed: true, reason: 'transaction write capability is allowed during mutate' }
  if (effect.effectKind === 'transaction_inspect' && effect.transactionScoped) return { allowed: true, reason: 'scoped transaction inspection is allowed during mutate' }
  if (effect.effectKind === 'transaction_inspect') return {
      allowed: false,
      reason: effect.reason ?? 'transaction inspection must declare an explicit transaction scope',
    }
  if (effect.preApplyValidation) return { allowed: true, reason: 'pre-apply transaction validation is allowed during mutate' }
  return {
    allowed: false,
    reason: `effect ${effect.effectKind} is not allowed during Mutate`,
  }
}

function allowVerify(effect: ToolEffectDescriptor): PhaseToolDecision {
  switch (effect.effectKind) {
    case 'execute':
      return { allowed: true, reason: 'execution is allowed during verify' }
    case 'transaction_inspect':
      return effect.transactionScoped
        ? { allowed: true, reason: 'scoped transaction inspection is allowed during verify' }
        : {
            allowed: false,
            reason:
              effect.reason ?? 'transaction inspection must declare an explicit transaction scope',
          }
    default:
      return {
        allowed: false,
        reason: `effect ${effect.effectKind} is not allowed during Verify`,
      }
  }
}

function allowSynthesis(effect: ToolEffectDescriptor): PhaseToolDecision {
  switch (effect.effectKind) {
    case 'memory':
      return effect.memoryAccess === 'write'
        ? { allowed: true, reason: 'memory write is allowed during synthesis' }
        : {
            allowed: false,
            reason: `effect ${effect.effectKind} is not allowed during Synthesis`,
          }
    case 'plan':
      return { allowed: true, reason: 'plan update is allowed during synthesis' }
    default:
      return {
        allowed: false,
        reason: `effect ${effect.effectKind} is not allowed during Synthesis`,
      }
  }
}

function resolveWorkspaceEffect(
  toolName: string,
  args: Record<string, unknown>
): Nullable<ToolEffectDescriptor> {
  const orchestration = getToolOrchestrationMetadata(toolName)

  if (orchestration?.disabledInOrchestrator) return {
      effectKind: 'write',
      canReadArbitrarySource: true,
      canMutateWorkspace: true,
      disabledInOrchestrator: true,
      reason: 'workspace batch mixes phases and is disabled in orchestrator mode',
      phaseHints: [],
    }

  if (orchestration?.nonTransactionalWorkspaceWrite) return {
      effectKind: 'write',
      canReadArbitrarySource: true,
      canMutateWorkspace: true,
      nonTransactionalWorkspaceWrite: true,
      reason: 'non-transactional workspace write',
      phaseHints: [],
    }

  switch (toolName) {
    case 'ws_prepare_edit':
      return {
        effectKind: 'write',
        canReadArbitrarySource: false,
        canMutateWorkspace: false,
        reason: 'prepare workspace transaction',
        phaseHints: ['Mutate'],
      }
    case 'ws_amend_edit':
      return {
        effectKind: 'write',
        canReadArbitrarySource: false,
        canMutateWorkspace: false,
        transactionScoped: hasTransactionScope(args),
        scopedTransactionIds: extractTransactionIds(args),
        reason: 'amend prepared workspace transaction',
        phaseHints: ['Mutate'],
      }
    case 'ws_commit_edit':
      return {
        effectKind: 'write',
        canReadArbitrarySource: false,
        canMutateWorkspace: true,
        reason: 'prepare, validate and apply workspace transaction',
        phaseHints: ['Mutate', 'Verify'],
      }
    case 'ws_apply_edit':
      return {
        effectKind: 'write',
        canReadArbitrarySource: false,
        canMutateWorkspace: true,
        transactionScoped: hasTransactionScope(args),
        scopedTransactionIds: extractTransactionIds(args),
        reason: 'apply workspace transaction',
        phaseHints: ['Mutate'],
      }
    case 'ws_rollback':
      return {
        effectKind: 'write',
        canReadArbitrarySource: false,
        canMutateWorkspace: true,
        transactionScoped: hasTransactionScope(args),
        scopedTransactionIds: extractTransactionIds(args),
        reason: 'rollback workspace transaction',
        phaseHints: ['Mutate'],
      }
    default:
      break
  }

  if (toolName === 'ws_diff') {
    const scopedTransactionIds = extractTransactionIds(args)
    return {
      effectKind: 'transaction_inspect',
      canReadArbitrarySource: scopedTransactionIds.isEmpty,
      canMutateWorkspace: false,
      transactionScoped: !scopedTransactionIds.isEmpty,
      scopedTransactionIds,
      reason: !scopedTransactionIds.isEmpty
        ? 'scoped workspace transaction diff'
        : 'unscoped workspace diff would inspect all transactions',
      phaseHints: ['Mutate', 'Verify'],
    }
  }

  if (toolName === 'ws_validate') {
    const scopedTransactionIds = extractTransactionIds(args)
    const hasPathScope = hasNonBlankPathArray(args.paths)
    if (!scopedTransactionIds.isEmpty && !hasPathScope) return {
        effectKind: 'transaction_inspect',
        canReadArbitrarySource: false,
        canMutateWorkspace: false,
        transactionScoped: true,
        scopedTransactionIds,
        preApplyValidation: true,
        reason: 'pre-apply validation of scoped transaction',
        phaseHints: ['Mutate'],
      }

    return {
      effectKind: 'read',
      canReadArbitrarySource: true,
      canMutateWorkspace: false,
      reason: hasPathScope
        ? 'path validation reads arbitrary workspace files'
        : 'unscoped validation reads arbitrary workspace state',
      phaseHints: ['Discovery', 'Replay'],
    }
  }

  if (toolName === 'get_session_edit_log') return {
      effectKind: 'transaction_inspect',
      canReadArbitrarySource: false,
      canMutateWorkspace: false,
      transactionScoped: true,
      reason: 'session edit log inspection',
      phaseHints: ['Mutate', 'Verify'],
    }

  if (WorkspaceInspectionToolNames.has(toolName) || toolName === 'git_diff' || toolName === 'git_status') return {
      effectKind: 'read',
      canReadArbitrarySource: true,
      canMutateWorkspace: false,
      reason: 'workspace inspection',
      phaseHints: ['Discovery', 'Replay'],
    }

  return null
}

function extractTransactionIds(args: Record<string, unknown>): string[] {
  const transactionIds = new Set<string>()
  addString(transactionIds, args.transactionId)
  addStringArray(transactionIds, args.transactionIds)
  addStringArray(transactionIds, args.sessionTransactionIds)
  return [...transactionIds]
}

function hasTransactionScope(args: Record<string, unknown>): boolean {
  return !extractTransactionIds(args).isEmpty
}

function addString(target: Set<string>, value: unknown): void {
  if (isNonBlankString(value)) {
    target.add(value.trim())
  }
}

function addStringArray(target: Set<string>, value: unknown): void {
  if (!isArray(value)) return
  for (const item of value) {
    addString(target, item)
  }
}
