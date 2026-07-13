import { lazy } from 'react'

import {
  ArtifactRenderToolNames,
  GitCommitsRenderToolNames,
  MemoryRecallRenderToolNames,
  SearchResultRenderToolNames,
  WebReadRenderToolNames,
} from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

// PERF GUARD: 注册文件会被 eager 扫描；每种 rich output 都要独立 lazy，不能恢复为一个
// 静态聚合 renderer，否则任意一种结果都会把全部 artifact/search/memory 视图一起加载。
const LazyArtifactToolRender = lazy(async () =>
  import('../richOutput/renderers/ArtifactToolRender').then((module) => ({
    default: module.ArtifactToolRender,
  }))
)
const LazyGitCommitsToolRender = lazy(async () =>
  import('../richOutput/renderers/GitCommitsToolRender').then((module) => ({
    default: module.GitCommitsToolRender,
  }))
)
const LazyMemoryRecallToolRender = lazy(async () =>
  import('../richOutput/renderers/MemoryRecallToolRender').then((module) => ({
    default: module.MemoryRecallToolRender,
  }))
)
const LazySearchResultToolRender = lazy(async () =>
  import('../richOutput/renderers/SearchResultToolRender').then((module) => ({
    default: module.SearchResultToolRender,
  }))
)
const LazyWebReadToolRender = lazy(async () =>
  import('../richOutput/renderers/WebReadToolRender').then((module) => ({
    default: module.WebReadToolRender,
  }))
)

export default [
  defineToolRenderRegistration({
    toolNames: SearchResultRenderToolNames,
    component: LazySearchResultToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: WebReadRenderToolNames,
    component: LazyWebReadToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: ArtifactRenderToolNames,
    component: LazyArtifactToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: MemoryRecallRenderToolNames,
    component: LazyMemoryRecallToolRender,
  }),
  defineToolRenderRegistration({
    toolNames: GitCommitsRenderToolNames,
    component: LazyGitCommitsToolRender,
  }),
]
