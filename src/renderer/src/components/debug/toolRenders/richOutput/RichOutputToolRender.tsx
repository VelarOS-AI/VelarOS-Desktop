import { ToolRenderRegistry } from '@utils/tool/ToolRenderRegistry'
import { ArtifactToolRender } from '@components/debug/toolRenders/richOutput/renderers/ArtifactToolRender'
import { GitCommitsToolRender } from '@components/debug/toolRenders/richOutput/renderers/GitCommitsToolRender'
import { MemoryRecallToolRender } from '@components/debug/toolRenders/richOutput/renderers/MemoryRecallToolRender'
import { SearchResultToolRender } from '@components/debug/toolRenders/richOutput/renderers/SearchResultToolRender'
import { WebReadToolRender } from '@components/debug/toolRenders/richOutput/renderers/WebReadToolRender'

ToolRenderRegistry.register('web_search', SearchResultToolRender)
ToolRenderRegistry.register('web_read', WebReadToolRender)
ToolRenderRegistry.register('produce_artifact', ArtifactToolRender)
ToolRenderRegistry.register('recall_memory', MemoryRecallToolRender)
ToolRenderRegistry.register('browse_memory', MemoryRecallToolRender)
ToolRenderRegistry.register('lookup_entity', MemoryRecallToolRender)
ToolRenderRegistry.register('get_user_profile', MemoryRecallToolRender)
ToolRenderRegistry.register('get_git_commits', GitCommitsToolRender)

export {
  ArtifactToolRender,
  GitCommitsToolRender,
  MemoryRecallToolRender,
  SearchResultToolRender,
  WebReadToolRender,
}
