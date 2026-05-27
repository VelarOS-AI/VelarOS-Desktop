import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  BrowserArtifactReadCapability,
  BrowserArtifactWriteCapability,
  BrowserControlCapability,
} from './Capabilities'
import {
  generateBrowserRecipeSkeleton,
  generateBrowserRecipeSkeletonFromSnapshot,
  readBrowserRecipeRun,
  readBrowserRecipeSkeleton,
  rerunBrowserRecipeFromRun,
} from './RecipeArtifacts'
import { runBrowserRecipeSkeleton } from './RecipeRun'
import type { VelaTool } from './Types'
