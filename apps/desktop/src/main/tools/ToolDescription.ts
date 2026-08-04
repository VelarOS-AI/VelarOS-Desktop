import type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionParts,
  StructuredToolDescriptionSpec,
  ToolDescriptionDetail,
} from '@velaros-ai/agent/tool-contract'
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
} from '@velaros-ai/agent/tool-contract'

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
