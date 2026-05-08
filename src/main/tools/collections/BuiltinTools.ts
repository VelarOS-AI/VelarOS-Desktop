import { createAskUserTool, createRequestConfirmationTool } from '../../domain/execution'
import { enableToolCategories, listTools } from './BuiltinToolCategoryTools'
import { getPlan, updatePlan } from './BuiltinPlanTools'
import { openUrl, suggestSystemToolInstall } from './BuiltinSystemUtilityTools'

/**
 * 通用内置工具集合。
 *
 * 这些工具默认归入 general 类别，负责工具发现、能力启用、计划同步、
 * 用户确认、外部 URL 打开以及系统工具安装申请。
 */
export const builtinTools = {
  /** 查看当前上下文可用工具和类别。 */
  list_tools: listTools,
  /** 申请启用按需工具类别或插件 feature。 */
  enable_tool_categories: enableToolCategories,
  /** 更新当前 execution 的可见计划。 */
  update_plan: updatePlan,
  /** 读取当前 execution 计划。 */
  get_plan: getPlan,
  /** 请求用户批准安装缺失的系统命令。 */
  suggest_system_tool_install: suggestSystemToolInstall,
  /** 在系统默认浏览器打开 URL。 */
  open_url: openUrl,
  /** 通用确认工具，由 execution 域创建。 */
  request_confirmation: createRequestConfirmationTool(),
  /** 通用询问用户工具，由 execution 域创建。 */
  ask_user: createAskUserTool(),
}
