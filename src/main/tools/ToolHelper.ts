// 工具集合的统一转出口。
//
// ToolCollections 只从这里导入各类工具集合，避免每个使用方都知道 collections
// 目录内部结构；新增集合时在这里补一行导出即可。
export { builtinTools } from './collections/BuiltinTools'
export { widgetTools } from './collections/WidgetTools'
export { richOutputTools, webTools } from './collections/RichOutputTools'
export { memoryRecallTools } from './collections/rich-output/MemoryRecallTools'
export { officeTools } from './collections/office'
export { browserTools } from './collections/BrowserTools'
export {
  workspaceInspectTools,
  workspaceEditTools,
  workspaceExecuteTools,
} from './collections/CodingTools'
export { knowledgeTools } from './collections/KnowledgeTools'
export { systemTools } from './collections/SystemTools'
export { memoryTools } from './collections/MemoryTools'
