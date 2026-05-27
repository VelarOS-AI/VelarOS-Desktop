import { z } from 'zod'

import type {
  BrowserWorkspaceArtifactFormat,
  BrowserWorkspaceArtifactKind,
} from '@velaros/core/types'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
  refineRecursiveTraversalInput,
  requiredResultLimit,
} from '@velaros/core/utils/ToolInputBounds'

import { BrowserArtifactReadCapability, BrowserArtifactWriteCapability } from './Capabilities'
import { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'
