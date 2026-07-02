import { confirmationTools } from '../../../execution/domain/Confirmation.tool'
import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { activeDirectiveTools } from './ActiveDirectives.tool'
import { backgroundJobTools } from './BackgroundJobs.tool'
import { categoriesTools } from './Categories.tool'
import { contextDistillTools } from './ContextDistill.tool'
import { contextRetrievalTools } from './ContextRetrieval.tool'
import { dispatchAgentTools } from './DispatchAgent.tool'
import { goalTools } from './Goals.tool'
import { plansTools } from './Plans.tool'
import { scheduledTaskTools } from './ScheduledTask.tool'
import { systemUtilityTools } from './SystemUtility.tool'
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
  ...activeDirectiveTools,
  ...userActionCardTools,
  ...scheduledTaskTools,
  ...dispatchAgentTools,
  ...backgroundJobTools,
  ...contextRetrievalTools,
  ...contextDistillTools,
  ...goalTools,
  ...plansTools,
  ...systemUtilityTools,
  ...waitForObservationTools,
  ...confirmationTools,
}

export const builtinTools = structureToolDescriptionsForCategory(rawBuiltinTools, 'general')
