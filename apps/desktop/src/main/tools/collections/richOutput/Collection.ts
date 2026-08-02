import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { artifactTools } from './Artifacts.tool'

/**
 * general 分类下的富输出工具。
 *
 * 这里只保留不能由 Project/System 命令稳定替代的结构化产物输出。
 */
const rawRichOutputTools = {
  /** 导出可下载、可继续打开的工作区文件。 */
  'artifact:produce': artifactTools['artifact:produce'],
}

export const richOutputTools = structureToolDescriptionsForCategory(rawRichOutputTools, 'general')

/** web 分类工具：联网搜索和网页读取。 */
export { createWebTools } from './WebTools'
