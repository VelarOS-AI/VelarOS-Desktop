import { artifactTools } from './rich-output/ArtifactTools'
import { gitHistoryTools } from './rich-output/GitHistoryTools'

/**
 * general 分类下的富输出工具。
 *
 * 注：get_git_commits 物理上属于这个集合，但经由 ToolCategoryOverrides
 * 将其有效归属到 workspace-inspect 分类。
 */
export const richOutputTools = {
  /** 生成可在对话中展示的富文本/文件产物。 */
  produce_artifact: artifactTools.produce_artifact,
  /** 读取 Git 提交历史（有效分类为 workspace-inspect）。 */
  get_git_commits: gitHistoryTools.get_git_commits,
}

/** web 分类工具：联网搜索和网页读取。 */
export { webTools } from './rich-output/WebSearchTools'
