import { z } from 'zod'

import { WorkspaceBundleMemberIds } from '@velaros/core/constants/toolCategories'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import type { VelaTool } from './Types'
