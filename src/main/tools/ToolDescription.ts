import type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionParts,
  StructuredToolDescriptionSpec,
  ToolDescriptionDetail,
} from '@velaros/core/utils/ToolDescription'
import {
  compactStructuredParameterDescription,
  compactStructuredToolDescription,
  isStructuredParameterDescription,
  isStructuredToolDescription,
  parseStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
} from '@velaros/core/utils/ToolDescription'

export type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionParts,
  StructuredToolDescriptionSpec,
  ToolDescriptionDetail,
}

export {
  compactStructuredParameterDescription,
  compactStructuredToolDescription,
  isStructuredParameterDescription,
  isStructuredToolDescription,
  parseStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
}
