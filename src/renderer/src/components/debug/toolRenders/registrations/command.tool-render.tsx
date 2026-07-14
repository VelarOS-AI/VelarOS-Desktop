import { lazy } from 'react'

import { CommandToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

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
