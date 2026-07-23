import { lazy } from 'react'

import { defineToolRenderRegistration } from '@velaros/conversation-ui'

import { CommandToolNames } from '@shared/constants/toolRendering'

// PERF GUARD: 注册文件会被 eager 扫描，实际 renderer 必须保留在 React.lazy 后面。
const LazyCommandToolRender = lazy(async () =>
  import('../command/CommandToolRender').then((module) => ({
    default: module.CommandToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: CommandToolNames,
  component: LazyCommandToolRender,
})
