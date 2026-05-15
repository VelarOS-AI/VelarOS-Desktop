import { WorkspacePrepareEditToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { WorkspacePrepareEditRender } from '../fileChange/BatchEditToolRender'

export default defineToolRenderRegistration({
  toolNames: WorkspacePrepareEditToolNames,
  component: WorkspacePrepareEditRender,
})
