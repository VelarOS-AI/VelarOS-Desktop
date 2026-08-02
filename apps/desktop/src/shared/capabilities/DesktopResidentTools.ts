/**
 * Desktop 显式组装的常驻工具顺序。
 *
 * 不再包含工作区登记和 Workbench 导航；Workspace、Browser 能力只在各自表面注入，
 * 每个工具仍受运行态可用性判断约束。
 *
 * **不要往这里抄 mod 工具名**（判决，已踩过）：mod 工具的常驻由「它的类别在该空间是默认档」
 * 表达（`DesktopAgentRuntimePolicy.getResidency` 把 `getDefaultToolCategoriesForSpace(space)`
 * 的全部工具并进常驻集），不需要第二份名单。曾经这里手抄了 3 个 game 工具，而 mod 清单声明的是
 * 6 个——两份闭集当场分家，且新增 mod 工具永远不会自动跟上。
 */
export const ResidentControlToolNames = [
  'tooling:map',
  'tooling:replace',
  'plan:update',
  'goal:get',
  'goal:create',
  'goal:update',
  'proposal:get',
  'proposal:review',
  'context:recall',
  'context:distill',
  'interaction:confirm',
  'interaction:show_action_cards',
  'interaction:ask_user',
  'interaction:read_me',
  'agent:dispatch',
  'system:notify',
  'ui:show_widget',
  'artifact:produce',
] as const
