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
