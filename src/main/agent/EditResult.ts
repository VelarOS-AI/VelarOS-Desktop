import { CodingSessionEditResultHelper as BaseEditResultClassifier } from '@velaros/agent-runtime'

import { ToolCategoryToolNames } from '../tools/ToolCollections'

class EditResultClassifier extends BaseEditResultClassifier {
  constructor() {
    super({
      editToolNames: ToolCategoryToolNames['workspace-edit'],
      officeToolNames: ToolCategoryToolNames.office,
    })
  }
}

export { EditResultClassifier }
export { EditResultClassifier as CodingSessionEditResultHelper }
