import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import type { ProjectContextInclude } from './Helpers'
import {
  filterProjectContextSummary,
  optionalProjectDiscoveryLimit,
  projectContextIncludeSchema,
  projectDiscoveryScanBaseSchema,
} from './Helpers'
import type { VelaTool } from './Types'
