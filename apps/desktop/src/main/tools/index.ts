// main/tools 对外的类型出口。
//
// 这里只导出类型，运行时代码通过具体模块导入，避免 index 造成工具集合提前加载。
export type { ToolProvider, ToolRegistration } from './Provider'
export type { ToolBootstrap } from './ToolBootstrap'
export type { ToolRegistry } from './ToolRegistry'
export type {
  AgentConfig,
  AgentEvent,
  SubAgentOptions,
  ToolContext,
  ToolPermission,
  TurnState,
  VelaTool,
} from './ToolTypes'
