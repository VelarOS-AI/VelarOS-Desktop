import { GoalToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { GoalToolRender } from '../goal/GoalToolRender'

export default defineToolRenderRegistration({
  toolNames: GoalToolNames,
  component: GoalToolRender,
})
