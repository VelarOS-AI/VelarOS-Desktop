// tool-library：host 无关的 generic 工具库顶域（核心面契约 + 工具定义入口 + generic 工具集合）。
// 可被 web 桥 / serve / 任意 host 消费；对 @velaros/memory 零 import、对浏览器零引用。

export * from './builtin/BackgroundJobs.tool'
export * from './builtin/ContextDistill.tool'
export * from './builtin/SystemToolInstall.tool'
export * from './defineVelaTool'
export * from './KernelToolContext'
