import type { ToolDescriptor } from '@velaros/core/types'

import { decideToolCategoryAccess, type ToolCategoryUnavailableReason } from './access-policy'
import type {
  RegisteredToolMap,
  ToolCapabilityPage,
  ToolCapabilityReason,
  ToolCapabilityRegistryContext,
  ToolCapabilityRegistryListOptions,
  ToolCapabilitySchemaPolicy,
} from './capability-types'
import type {
  ToolDiscoveryAvailability,
  ToolDiscoveryToolAvailabilityInput,
} from './discovery-availability'
import {
  isReflectEligibleDiscoveryAvailability,
  nextActionForDiscoveryAvailability,
  resolveToolDiscoveryAvailability,
  schemaStateForDiscoveryAvailability,
} from './discovery-availability'
import {
  defaultRuntimePromptFeaturePolicy,
  type RuntimePromptFeaturePolicy,
} from './prompt-feature-policy'
import { ToolRegistryHelper } from './registry'
import { isPluginBackedToolCategory } from './tool-space-resolver'
import type { RegisteredTool, RegistryTool, ToolRegistryContext } from './types'

function schemaPolicyForAvailability(
  availability: ToolDiscoveryAvailability
): ToolCapabilitySchemaPolicy {
  if (availability === 'visible') {
    return 'full'
  }
  return 'preview'
}

function reason(
  layer: ToolCapabilityReason['layer'],
  code: string,
  message: string,
  details?: Record<string, unknown>
): ToolCapabilityReason {
  return { layer, code, message, details }
}

function categoryAccessReason(
  unavailableReason: Nullable<ToolCategoryUnavailableReason>
): Nullable<ToolCapabilityReason> {
  switch (unavailableReason) {
    case 'missing-workspace':
      return reason('workspace', 'missing-root', '当前没有可用工作区 root。')
    case 'browser-mode-isolation':
      return reason('browser_mode', 'isolated', '当前 browser mode 隔离了本地工具类别。')
    default:
      return null
  }
}

function descriptorForRegisteredTool<TTool extends RegistryTool<any>>(
  name: string,
  entry: RegisteredTool<TTool>,
  systemEnabled: boolean
): ToolDescriptor {
  return {
    descriptorId: entry.descriptorId ?? name,
    name,
    description: entry.tool.description,
    role: entry.tool.role,
    permissions: entry.tool.permissions,
    capabilities: entry.tool.capabilities,
    exposure: entry.tool.exposure,
    categoryId: entry.categoryId,
    systemEnabled,
    providerId: entry.providerId,
    providerKind: entry.providerKind,
    registrationStatus: entry.registrationStatus ?? 'active',
    overriddenByProviderId: entry.overriddenByProviderId,
    overriddenByProviderKind: entry.overriddenByProviderKind,
  }
}

function reasonsForToolPage(input: {
  categoryAllowed: boolean
  categoryAccessAllowed: boolean
  categoryUnavailableReason: Nullable<ToolCategoryUnavailableReason>
  systemEnabled: boolean
  missingPermissions: string[]
  runtimeAvailable: boolean
  visible: boolean
  categoryEnabled: boolean
  activeCategory: boolean
  availability: ToolDiscoveryAvailability
  pluginBacked: boolean
}): ToolCapabilityReason[] {
  const reasons: ToolCapabilityReason[] = []

  if (!input.categoryAllowed) {
    reasons.push(reason('role', 'category-not-allowed', '当前角色或运行配置不允许该工具类别。'))
  }

  const accessReason = categoryAccessReason(input.categoryUnavailableReason)
  if (!input.categoryAccessAllowed && accessReason) {
    reasons.push(accessReason)
  }

  if (!input.systemEnabled) {
    reasons.push(reason('system', 'system-disabled', '该工具已被系统设置禁用。'))
  }

  if (!input.missingPermissions.isEmpty) {
    reasons.push(
      reason('permission', 'missing-permission', '当前会话缺少该工具要求的权限。', {
        permissions: input.missingPermissions,
      })
    )
  }

  if (!input.runtimeAvailable) {
    reasons.push(
      reason('runtime', 'runtime-unavailable', '工具注册存在，但当前运行态不可用。')
    )
  }

  if (input.visible) {
    reasons.push(reason('resident', 'visible', '该工具已驻留在本轮 tools 中。'))
  } else if (input.availability === 'loadable') {
    reasons.push(
      reason(
        'resident',
        input.categoryEnabled && !input.activeCategory ? 'inactive-category' : 'loadable',
        '该工具已授权但未驻留，可按需换入动态工具空间。'
      )
    )
  } else if (input.availability === 'requires_approval') {
    reasons.push(reason('approval', 'required', '该工具类别需要先申请启用。'))
  } else if (input.pluginBacked) {
    reasons.push(reason('plugin', 'user-action-required', '该工具类别依赖用户手动开启插件。'))
  }

  return reasons
}

class ToolCapabilityRegistry {
  private readonly helper: ToolRegistryHelper

  constructor(
    promptFeaturePolicy: RuntimePromptFeaturePolicy = defaultRuntimePromptFeaturePolicy
  ) {
    this.helper = new ToolRegistryHelper(promptFeaturePolicy)
  }

  public listTools<TContext extends ToolRegistryContext, TTool extends RegistryTool<TContext>>(
    registry: RegisteredToolMap<TTool>,
    ctx: TContext,
    options: ToolCapabilityRegistryListOptions = {}
  ) {
    return this.helper.listAvailable(registry, ctx, options.allowList, options.scope ?? 'enabled')
  }

  public listCategories<
    TContext extends ToolRegistryContext,
    TTool extends RegistryTool<TContext>,
  >(
    registry: RegisteredToolMap<TTool>,
    ctx: TContext,
    options: ToolCapabilityRegistryListOptions = {}
  ) {
    return this.helper.listCategories(registry, ctx, options.allowList, options.scope ?? 'enabled')
  }

  public listCapabilityPages<
    TContext extends ToolCapabilityRegistryContext,
    TTool extends RegistryTool<TContext>,
  >(
    registry: RegisteredToolMap<TTool>,
    ctx: TContext,
    options: Pick<ToolCapabilityRegistryListOptions, 'allowList'> = {}
  ): ToolCapabilityPage[] {
    const visibleNames = new Set(
      this.listTools(registry, ctx, {
        allowList: options.allowList,
        scope: 'enabled',
      }).map((tool) => tool.name)
    )
    const pages: ToolCapabilityPage[] = []

    for (const [name, entry] of registry) {
      if (options.allowList && !options.allowList.includes(name)) {
        continue
      }

      const categoryAccess = decideToolCategoryAccess(entry.categoryId, {
        roleId: ctx.role.id,
        browserModeActive: ctx.isBrowserModeActive(),
        hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
      })
      const systemEnabled = ctx.isToolSystemEnabled(name)
      const categoryAllowed = ctx.codingSession.isToolCategoryAllowed(entry.categoryId)
      const categoryEnabled = ctx.codingSession.hasToolCategoryAccess(entry.categoryId)
      const activeCategory = ctx.codingSession.hasActiveToolCategoryAccess(entry.categoryId)
      const runtimeAvailable = entry.tool.isAvailable ? entry.tool.isAvailable(ctx) : true
      const missingPermissions = entry.tool.permissions.filter(
        (permission) => !ctx.grantedPermissions.has(permission)
      )
      const visible = visibleNames.has(name)
      const pluginBacked = isPluginBackedToolCategory(entry.categoryId)
      const availabilityInput: ToolDiscoveryToolAvailabilityInput = {
        toolName: name,
        categoryId: entry.categoryId,
        categoryEnabled,
        categoryAllowed,
        categoryAccessAllowed: categoryAccess.allowed,
        categoryUnavailableReason: categoryAccess.reason,
        pluginBacked,
        hasRuntimeAvailableTool: runtimeAvailable,
        requiresApproval: false,
        systemEnabled,
        visible,
        runtimeAvailable,
        hasMissingPermissions: !missingPermissions.isEmpty,
      }
      const availability = resolveToolDiscoveryAvailability(availabilityInput)

      pages.push({
        id: `tool:${name}`,
        kind: 'tool',
        name,
        categoryId: entry.categoryId,
        descriptor: descriptorForRegisteredTool(name, entry, systemEnabled),
        permissions: [...entry.tool.permissions],
        availability,
        schemaState: schemaStateForDiscoveryAvailability(availability),
        schemaPolicy: schemaPolicyForAvailability(availability),
        nextAction: nextActionForDiscoveryAvailability(availability),
        resident: visible,
        reflectEligible:
          isReflectEligibleDiscoveryAvailability(availability) && entry.tool.role !== 'control',
        reasons: reasonsForToolPage({
          categoryAllowed,
          categoryAccessAllowed: categoryAccess.allowed,
          categoryUnavailableReason: categoryAccess.reason,
          systemEnabled,
          missingPermissions,
          runtimeAvailable,
          visible,
          categoryEnabled,
          activeCategory,
          availability,
          pluginBacked,
        }),
      })
    }

    return pages
  }
}

export { ToolCapabilityRegistry }
