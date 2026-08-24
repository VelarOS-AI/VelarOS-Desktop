/**
 * Desktop 显式组装的常驻工具顺序。
 *
 * 不再包含工作区登记和 Workbench 导航；Workspace、Browser 能力只在各自表面注入，
 * 每个工具仍受运行态可用性判断约束。
 *
 * **不要往这里抄领域或 mod 工具名**：可用类别与常驻 schema 是两个概念。领域工具由空间配方
 * 声明可用，需要无条件常驻的极少数工具再由对应 mod 的 `residentInSpaces` 显式声明；不能把某个
 * 空间的默认类别整包钉进每轮请求。
 */
export const ResidentControlToolNames = [
  'tooling:map',
  'tooling:read',
  'tooling:replace',
  'context:recall',
  'context:distill',
  'directive:list',
  'directive:upsert',
  'directive:archive',
  'interaction:confirm',
  'interaction:ask_user',
  'agent:dispatch',
  'system:notify',
] as const

/**
 * 跨空间常用工具:不属于任何一个空间的职责包,但每个空间的日常任务都在用。
 *
 * 与上面的控制面分开列,是因为两者的入选理由不同:控制面是 agent 运行自身需要的机制,
 * 这里是**高频领域动作**。判据只有一条——「常用到不值得为它先跑一轮 tooling:map」。
 * 够不上这条的一律不进:排障工具、单模式专用工具(goal/plan 由模式激活时另行保护)、
 * 特化产出工具(office / schedule / ui:show_widget)都从工具地图按名换入；Project 自己决定
 * `project:query-code` 是否常驻项目空间。
 */
export const ResidentCommonToolNames = [
  'web:search',
  'web:read',
  'artifact:produce',
  'memory:search',
  'memory:save',
  'interaction:show_action_cards',
  // agent:dispatch 的 async 模式明写「用 job:wait / job:read_output 收束」;这两个不常驻,
  // 派完异步子 Agent 的下一轮就会撞到取不回结果的死角。
  'job:wait',
  'job:read_output',
] as const
