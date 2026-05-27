import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'

import { isGitToolAvailable, runWithDirectory } from './Helpers'
import type { VelaTool } from './Types'
