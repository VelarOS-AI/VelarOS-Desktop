import { gitHistoryTools } from '@velaros-ai/agent-runtime'

import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { artifactTools } from './Artifacts.tool'

/**
 * general 分类下的富输出工具。
 *
 * 注：get_git_commits 物理上属于这个集合，但核心 ToolMetadataCatalog 会将其有效归属到
 * workspace-inspect 分类。
 */
const rawRichOutputTools = {
  /** 导出可下载、可继续打开的工作区文件。 */
  produce_artifact: artifactTools.produce_artifact,
  /** 读取 Git 提交历史（有效分类为 workspace-inspect）。 */
  get_git_commits: gitHistoryTools.get_git_commits,
}

export const richOutputTools = structureToolDescriptionsForCategory(rawRichOutputTools, 'general')

/** web 分类工具：联网搜索和网页读取。 */
export { createWebTools } from './WebTools'
