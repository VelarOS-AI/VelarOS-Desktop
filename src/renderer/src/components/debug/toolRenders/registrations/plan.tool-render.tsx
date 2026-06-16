import { GoalToolNames, PlanToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { PlanToolRender } from '../plan/PlanToolRender'

export default defineToolRenderRegistration({
  toolNames: [...PlanToolNames, ...GoalToolNames],
  component: PlanToolRender,
})
