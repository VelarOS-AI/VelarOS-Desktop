import { createRequestConfirmationTool } from '../../../execution/domain/ConfirmationTool'
import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import {
  disableToolCategories,
  enableToolCategories,
  listAvailableTools,
  listInactivePlugins,
  loadToolSchemas,
  viewToolMap,
} from './Categories'
import {
  readEvidence,
  readToolPayload,
  retrieveChatContext,
  searchConversationHistory,
  searchTerminalOutput,
} from './ContextRetrieval'
import { getPlan, updatePlan } from './Plans'
import { switchRunProfile } from './RunProfiles'
import { suggestSystemToolInstall } from './SystemUtility'
import { switchToolSurfaceProfile } from './ToolSurfaceProfiles'
import { showUserActionCards } from './UserActionCard'
import { waitForObservation } from './WaitForObservation'

/**
 * 通用内置工具集合。
 *
 * 这些工具默认归入 general 类别，负责工具发现、按需能力的启用与收回、计划同步、
 * 用户确认以及系统工具安装申请。
 */
const rawBuiltinTools = {
  /** 列出当前上下文真实可见工具。 */
  list_available_tools: listAvailableTools,
  /** 查看当前对话可用工具的完整地图。 */
  view_tool_map: viewToolMap,
  /** 按工具名请求后续轮次注入具体 schema。 */
  load_tool_schemas: loadToolSchemas,
  /** 查询当前未开启插件。 */
  list_inactive_plugins: listInactivePlugins,
  /** 展示通用用户动作卡片组，可由模型决定阻塞或非阻塞。 */
  show_user_action_cards: showUserActionCards,
  /** 按需取回压缩历史中的会话/工具 payload。 */
  retrieve_chat_context: retrieveChatContext,
  /** 搜索较早的可见聊天记录。 */
  search_conversation_history: searchConversationHistory,
  /** 读取 Context OS evidence ledger 记录。 */
  read_evidence: readEvidence,
  /** 按 toolCallId 读取保存的工具 payload。 */
  read_tool_payload: readToolPayload,
  /** 搜索保存的内部终端日志片段。 */
  search_terminal_output: searchTerminalOutput,
  /** 申请启用按需工具类别或插件 feature。 */
  enable_tool_categories: enableToolCategories,
  /** 卸载已加载的按需工具类别或插件 feature。 */
  disable_tool_categories: disableToolCategories,
  /** 更新当前 execution 的可见计划。 */
  update_plan: updatePlan,
  /** 读取当前 execution 计划。 */
  get_plan: getPlan,
  /** 请求用户批准安装缺失的系统命令。 */
  suggest_system_tool_install: suggestSystemToolInstall,
  /** 短时等待一个可观察条件，然后把最新证据交还给模型。 */
  wait_for_observation: waitForObservation,
  /** 切换当前执行使用的工具模式复杂度。 */
  switch_tool_surface_profile: switchToolSurfaceProfile,
  /** 切换当前执行使用的综合运行模式。 */
  switch_run_profile: switchRunProfile,
  /** 通用确认工具，由 execution 域创建。 */
  request_confirmation: createRequestConfirmationTool(),
}

export const builtinTools = structureToolDescriptionsForCategory(rawBuiltinTools, 'general')
