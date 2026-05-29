import type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionSpec,
  ToolDescriptionDetail,
} from '@velaros/core/utils/ToolDescription'
import {
  compactStructuredParameterDescription,
  compactStructuredToolDescription,
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
} from '@velaros/core/utils/ToolDescription'

export type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionSpec,
  ToolDescriptionDetail,
}

export {
  compactStructuredParameterDescription,
  compactStructuredToolDescription,
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
}
