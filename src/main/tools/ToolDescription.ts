import type {
  StructuredParameterDescriptionSpec,
  StructuredToolDescriptionSpec,
} from '@velaros/core/utils/ToolDescription'
import {
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
} from '@velaros/core/utils/ToolDescription'

export type { StructuredParameterDescriptionSpec, StructuredToolDescriptionSpec }

export {
  isStructuredParameterDescription,
  isStructuredToolDescription,
  renderParameterDescription,
  renderToolDescription,
  structureToolDescriptionForModel,
  structureToolDescriptionsForCategory,
}
