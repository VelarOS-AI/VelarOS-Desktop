import { createAskUserTool, createRequestConfirmationTool } from '../../domain/execution'
import { enableToolCategories, listTools } from './BuiltinToolCategoryTools'
import { getPlan, updatePlan } from './BuiltinPlanTools'
import { openUrl, suggestSystemToolInstall } from './BuiltinSystemUtilityTools'

export const builtinTools = {
  list_tools: listTools,
  enable_tool_categories: enableToolCategories,
  update_plan: updatePlan,
  get_plan: getPlan,
  suggest_system_tool_install: suggestSystemToolInstall,
  open_url: openUrl,
  request_confirmation: createRequestConfirmationTool(),
  ask_user: createAskUserTool(),
}
