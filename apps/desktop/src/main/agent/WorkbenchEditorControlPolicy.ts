import { isWorkbenchEditorControlAvailable as runnerIsWorkbenchEditorControlAvailable } from '@velaros/agent-runtime'

/**
 * 迁移垫片：Workbench 编辑器命令可见性门已入 `@velaros/agent-runtime`（runner 单元）。
 * 此处按旧路径以绑定转发，供 tools/collections 消费点无改动引用。
 */
export const isWorkbenchEditorControlAvailable = runnerIsWorkbenchEditorControlAvailable
