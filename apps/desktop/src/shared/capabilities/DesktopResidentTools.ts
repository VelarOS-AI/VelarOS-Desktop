/**
 * Desktop 显式组装的常驻工具顺序。
 *
 * 不再包含工作区登记和 Workbench 导航；Workspace、Browser 能力只在各自表面注入，
 * 每个工具仍受运行态可用性判断约束。
 */
export const ResidentControlToolNames = [
  'tool_map',
  'tool_replace',
  'read',
  'list',
  'grep',
  'bash',
  'update_plan',
  'get_goal',
  'create_goal',
  'update_goal',
  'get_proposal',
  'proposal_review',
  'ws_edit',
  'edit',
  'ps',
  'open',
  'recall_context',
  'distill_context',
  'request_confirmation',
  'show_user_action_cards',
  'ask_user',
  'ws_read',
  'ws_search',
  'git_status',
  'git_diff',
  'write',
  'dispatch_agent',
  'ws_run_command',
  'game_scene_edit',
  'game_run',
  'game_query_state',
  'suggest_system_tool_install',
  'show_widget',
  'produce_artifact',
  'action_card_read_me',
] as const
