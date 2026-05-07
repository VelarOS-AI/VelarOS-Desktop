import { artifactTools } from './rich-output/ArtifactTools'
import { gitHistoryTools } from './rich-output/GitHistoryTools'
import { memoryRecallTools } from './rich-output/MemoryRecallTools'
import { webTools } from './rich-output/WebSearchTools'

export const richOutputTools = {
  web_search: webTools.web_search,
  web_read: webTools.web_read,
  produce_artifact: artifactTools.produce_artifact,
  get_git_commits: gitHistoryTools.get_git_commits,
}

export { memoryRecallTools }
