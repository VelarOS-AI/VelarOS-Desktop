import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { artifactTools } from './Artifacts.tool'

/**
 * interaction 分类下的富输出工具。
 *
 * 这里只保留不能由 Project/System 命令稳定替代的结构化产物输出。
 *
 * **为什么不跟 `web:` 一起归 web 分类**（判决，别改回去）：设置页把「联网与产出」摆成一组是
 * 展示排版，运行时分类却是空间准入的承重墙——`web` 声明了 `defaultIn: [System]` 且
 * `deniedIn: [Browser]`，`artifact:produce` 挂过去就会在所有继承该类别策略的空间整个消失。
 * 而它是 `ResidentCommonToolNames` 里钦定的跨空间常驻工具。归 interaction 保住每空间可用。
 */
const rawRichOutputTools = {
  /** 导出可下载、可继续打开的工作区文件。 */
  'artifact:produce': artifactTools['artifact:produce'],
}

export const richOutputTools = structureToolDescriptionsForCategory(
  rawRichOutputTools,
  'interaction'
)
