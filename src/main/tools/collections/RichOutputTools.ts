import { artifactTools } from './rich-output/ArtifactTools'
import { gitHistoryTools } from './rich-output/GitHistoryTools'
import { memoryRecallTools } from './rich-output/MemoryRecallTools'
import { webTools } from './rich-output/WebSearchTools'

/** 通用富输出工具：网页搜索/读取、artifact 产物和 Git 历史展示。 */
export const richOutputTools = {
  /** 联网检索和网页正文读取。 */
  web_search: webTools.web_search,
  web_read: webTools.web_read,
  /** 生成可在对话中展示的富文本/文件产物。 */
  produce_artifact: artifactTools.produce_artifact,
  /** 读取 Git 提交历史，通常用于解释变更脉络。 */
  get_git_commits: gitHistoryTools.get_git_commits,
}

/** 记忆召回工具单独导出，ToolCollections 会把它归入 memory 类别。 */
export { memoryRecallTools }
