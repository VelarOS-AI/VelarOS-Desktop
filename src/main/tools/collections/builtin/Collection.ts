import { confirmationTools } from '../../../execution/domain/Confirmation.tool'
import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { categoriesTools } from './Categories.tool'
import { contextRetrievalTools } from './ContextRetrieval.tool'
import { dispatchAgentTools } from './DispatchAgent.tool'
import { plansTools } from './Plans.tool'
import { runProfilesTools } from './RunProfiles.tool'
import { systemUtilityTools } from './SystemUtility.tool'
import { timedToolCallTools } from './TimedToolCall.tool'
import { toolSurfaceProfilesTools } from './ToolSurfaceProfiles.tool'
import { userActionCardTools } from './UserActionCard.tool'
import { waitForObservationTools } from './WaitForObservation.tool'

/**
 * 通用内置工具集合。
 *
 * 这些工具默认归入 general 类别，负责工具发现、按需能力的启用与收回、计划同步、
 * 用户确认以及系统工具安装申请。
 */
const rawBuiltinTools = {
  ...categoriesTools,
  ...userActionCardTools,
  ...dispatchAgentTools,
  ...contextRetrievalTools,
  ...plansTools,
  ...systemUtilityTools,
  ...timedToolCallTools,
  ...waitForObservationTools,
  ...toolSurfaceProfilesTools,
  ...runProfilesTools,
  ...confirmationTools,
}

export const builtinTools = structureToolDescriptionsForCategory(rawBuiltinTools, 'general')
