import { confirmationTools } from '../../../execution/domain/Confirmation.tool'
import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { activeDirectiveTools } from './ActiveDirectives.tool'
import { agentWorkflowTools } from './AgentWorkflow.tool'
import { backgroundJobTools } from './BackgroundJobs.tool'
import { categoriesTools } from './Categories.tool'
import { cliConnectorTools } from './CliConnectors'
import { contextDistillTools } from './ContextDistill.tool'
import { contextRetrievalTools } from './ContextRetrieval.tool'
import { dispatchAgentTools } from './DispatchAgent.tool'
import { flagTaskTools } from './FlagTask.tool'
import { goalTools } from './Goals.tool'
import { plansTools } from './Plans.tool'
import { proposalTools } from './Proposals.tool'
import { scheduledTaskProposalTools } from './ScheduledTask.tool'
import { systemUtilityTools } from './SystemUtility.tool'
import { userActionCardTools } from './UserActionCard.tool'
import { workbenchWorkspaceTools } from './WorkbenchWorkspace.tool'

/**
 * 通用内置工具集合。
 *
 * 这些工具默认归入 general 类别，负责工具发现、按需能力的启用与收回、计划同步、
 * 用户确认以及系统工具安装申请。
 */
const rawBuiltinTools = {
  ...categoriesTools,
  ...workbenchWorkspaceTools,
  ...activeDirectiveTools,
  ...userActionCardTools,
  ...scheduledTaskProposalTools,
  ...flagTaskTools,
  ...dispatchAgentTools,
  ...agentWorkflowTools,
  ...backgroundJobTools,
  ...contextRetrievalTools,
  ...contextDistillTools,
  ...goalTools,
  ...plansTools,
  ...proposalTools,
  ...systemUtilityTools,
  ...confirmationTools,
  ...cliConnectorTools,
}

export const builtinTools = structureToolDescriptionsForCategory(rawBuiltinTools, 'general')
