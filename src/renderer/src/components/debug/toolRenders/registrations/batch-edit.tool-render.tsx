import { WorkspacePrepareEditToolNames } from '@shared/constants/toolRendering'
import { defineToolRenderRegistration } from '@utils/tool/ToolRenderRegistry'

import { WorkspaceEditToolRender } from '../fileChange/FileChangeToolRender'

export default defineToolRenderRegistration({
  toolNames: WorkspacePrepareEditToolNames,
  component: WorkspaceEditToolRender,
})
