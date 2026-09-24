/**
 * Desktop 专用的展示分组。
 *
 * 持久会话保留执行时的工具名称；这些集合只回答渲染问题（命令台要认出历史里的命令调用），
 * 因此按名称字面量登记，不依赖已退役的能力包。
 */
const CommandToolNames = ['project:run', 'system:run'] as const

const CommandToolNameSet = new Set<string>(CommandToolNames)

type CommandToolName = (typeof CommandToolNames)[number]

function isCommandToolName(toolName: string): toolName is CommandToolName {
  return CommandToolNameSet.has(toolName)
}

export { isCommandToolName }
