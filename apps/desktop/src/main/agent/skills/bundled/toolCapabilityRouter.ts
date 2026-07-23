const toolCapabilityRouterSkillMarkdown = `---
name: 工具能力路由
description: 当用户询问当前工作区能否完成某类任务，或当前能力需要发现、申请、配置或替代方案时使用。
version: 1.0.0
---

# 工具能力路由

帮助用户把目标映射到当前工作区实际存在的工具能力。Skill 只提供工作方法；插件和 Capability Provider 提供能力，真实可用性由本轮工具面与 activation 状态决定。

## 路由规则

1. 先读取当前工作区职责和本轮真实工具，不用其他工作区的工具补洞。
2. 需要新能力时，用 tool_map 查看 toolOsState、activation 和 dependencies，不要编造工具名。
3. 当前工作区列出的可申请插件可以由模型发起开启申请；用户批准、工具真实暴露后再执行。
4. 目标超出当前工作区职责时，只说明需要切换工作区，不在当前上下文里展开另一空间的执行流程。
5. 能力不可用时说明真实限制，并给出最短补齐路径或当前空间内的替代方案。

## 判断顺序

- resident：直接使用。
- loadable：按任务需要换入对应工具页或 capability 页。
- needs_setup：按 activation.dependencies 请求必要配置或用户批准。
- unavailable：停止重试，改用当前工作区内的替代能力或说明限制。

## 输出方式

直接告诉用户需要哪个能力、为什么需要、是否会触发确认卡。能力已可用时继续执行，不要停留在说明。
`

export { toolCapabilityRouterSkillMarkdown }
