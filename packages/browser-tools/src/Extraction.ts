import { z } from 'zod'

import { BrowserPageScriptBuilder } from '@velaros/browser-runtime'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import { BrowserArtifactWriteCapability, BrowserControlCapability } from './Capabilities'
import { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'
