import {
  ArtifactRenderToolNames,
  GitCommitsRenderToolNames,
  MemoryRecallRenderToolNames,
  SearchResultRenderToolNames,
  WebReadRenderToolNames,
} from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import {
  ArtifactToolRender,
  GitCommitsToolRender,
  MemoryRecallToolRender,
  SearchResultToolRender,
  WebReadToolRender,
} from '../richOutput/RichOutputToolRender'

export default [
  defineToolRenderRegistration({
    toolNames: SearchResultRenderToolNames,
    component: SearchResultToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: WebReadRenderToolNames,
    component: WebReadToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: ArtifactRenderToolNames,
    component: ArtifactToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: MemoryRecallRenderToolNames,
    component: MemoryRecallToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: GitCommitsRenderToolNames,
    component: GitCommitsToolRender,
  }),
]
