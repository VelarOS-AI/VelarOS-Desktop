import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import type { DevEnvironmentSection } from './Helpers'
import {
  devEnvironmentSectionSchema,
  filterDevEnvironmentSummary,
  optionalProjectDiscoveryLimit,
  projectDiscoveryScanBaseSchema,
} from './Helpers'
import type { VelaTool } from './Types'
