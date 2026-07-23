import { lazy } from 'react'

import { defineToolRenderRegistration } from '@velaros/conversation-ui'

import { FileChangeToolNames } from '@shared/constants/toolRendering'

// PERF GUARD: 注册文件会被 eager 扫描，实际 renderer 必须保留在 React.lazy 后面。
const LazyFileChangeToolRender = lazy(async () =>
  import('../fileChange/FileChangeToolRender').then((module) => ({
    default: module.FileChangeToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: FileChangeToolNames,
  component: LazyFileChangeToolRender,
})
