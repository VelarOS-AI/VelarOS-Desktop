import { lazy } from 'react'

import { GoalToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

// PERF GUARD: 注册文件会被 eager 扫描，实际 renderer 必须保留在 React.lazy 后面。
const LazyGoalToolRender = lazy(async () =>
  import('../goal/GoalToolRender').then((module) => ({
    default: module.GoalToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: GoalToolNames,
  component: LazyGoalToolRender,
})
