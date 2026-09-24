// 用途：登记 Desktop 类型检查分区，让调度器与结构门共用一份清单。

// 按运行环境分成四个独立程序：主进程（含预加载、共享代码与 IPC 契约）和渲染进程，各带一份测试。
// 分区只为给单个程序的内存与耗时设上限，不承担边界约束——模块边界由 arch-guard 管。
const TypecheckPartitions = Object.freeze([
  { name: 'node', group: 'node', config: 'tsconfig/typecheck/node.json' },
  { name: 'node-tests', group: 'node', config: 'tsconfig/typecheck/node-tests.json' },
  { name: 'web', group: 'web', config: 'tsconfig/typecheck/web.json' },
  { name: 'web-tests', group: 'web', config: 'tsconfig/typecheck/web-tests.json' },
])

export { TypecheckPartitions }
