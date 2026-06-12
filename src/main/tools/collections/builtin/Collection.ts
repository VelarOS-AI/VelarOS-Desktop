import { confirmationTools } from '../../../execution/domain/Confirmation.tool'
import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { activeDirectiveTools } from './ActiveDirectives.tool'
import { categoriesTools } from './Categories.tool'
import { legacyCategoriesTools } from './CategoriesLegacy.tool'
import { contextRetrievalTools } from './ContextRetrieval.tool'
import { dispatchAgentTools } from './DispatchAgent.tool'
import { goalTools } from './Goals.tool'
import { plansTools } from './Plans.tool'
import { runProfilesTools } from './RunProfiles.tool'
import { systemUtilityTools } from './SystemUtility.tool'
import { timedToolCallTools } from './TimedToolCall.tool'
import { userActionCardTools } from './UserActionCard.tool'
import { waitForObservationTools } from './WaitForObservation.tool'

function isLegacyToolLeaseEnabled(): boolean {
  return process.env.VELAROS_LEGACY_TOOL_LEASE === '1'
}

/**
 * 通用内置工具集合。
 *
 * 这些工具默认归入 general 类别，负责工具发现、按需能力的启用与收回、计划同步、
 * 用户确认以及系统工具安装申请。
 */
const rawBuiltinTools = {
  ...(isLegacyToolLeaseEnabled() ? legacyCategoriesTools : {}),
  ...categoriesTools,
  ...activeDirectiveTools,
  ...userActionCardTools,
  ...dispatchAgentTools,
  ...contextRetrievalTools,
  ...goalTools,
  ...plansTools,
  ...systemUtilityTools,
  ...(isLegacyToolLeaseEnabled() ? timedToolCallTools : {}),
  ...waitForObservationTools,
  ...runProfilesTools,
  ...confirmationTools,
}

export const builtinTools = structureToolDescriptionsForCategory(rawBuiltinTools, 'general')
