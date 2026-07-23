import { lazy } from 'react'

import { defineToolRenderRegistration } from '@velaros/conversation-ui'

import { PlanToolNames } from '@shared/constants/toolRendering'

// PERF GUARD: 注册文件会被 eager 扫描，实际 renderer 必须保留在 React.lazy 后面。
const LazyPlanToolRender = lazy(async () =>
  import('../plan/PlanToolRender').then((module) => ({
    default: module.PlanToolRender,
  }))
)

export default defineToolRenderRegistration({
  toolNames: PlanToolNames,
  component: LazyPlanToolRender,
})
