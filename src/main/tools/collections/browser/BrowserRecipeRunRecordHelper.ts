import type {
  BrowserRecipeSkeleton,
  BrowserSiteContext,
  BrowserWorkspaceArtifactRecord,
} from '@shared/types'
import type { ToolContext } from '../../ToolTypes'
import { createArtifactManager } from './BrowserToolContext'
import { isSameBrowserOrigin } from './BrowserRecipeArtifactPathHelper'
import type {
  BrowserRecipeExecutionPlan,
  BrowserRecipeRunStepResult,
} from './BrowserRecipePlanHelper'

interface BrowserRecipeRunSnapshotArtifacts {
  before: BrowserWorkspaceArtifactRecord | null
  after: BrowserWorkspaceArtifactRecord | null
}

interface BrowserRecipeRunRecordArtifact {
  recipePath: string
  recipeUrl: string
  recipeTitle: string
  dryRun: boolean
  startedAt: number
  finishedAt: number
  activeBrowserContext: BrowserSiteContext | null
  executableStepCount: number
  executedStepCount: number
  readyStepCount: number
  missingInputCount: number
  skippedStepCount: number
  requiredInputNames: string[]
  optionalInputNames: string[]
  unusedInputNames: string[]
  missingInputs: BrowserRecipeExecutionPlan['missingInputs']
  snapshotArtifacts: BrowserRecipeRunSnapshotArtifacts
  snapshotSaveSkippedReason: string | null
  stepResults: BrowserRecipeRunStepResult[]
}

function buildBrowserRecipeRunRecord(input: {
  recipePath: string
  recipe: BrowserRecipeSkeleton
  dryRun: boolean
  startedAt: number
  finishedAt: number
  activeBrowserContext: BrowserSiteContext | null
  executionPlan: BrowserRecipeExecutionPlan
  stepResults: BrowserRecipeRunStepResult[]
  snapshotArtifacts: BrowserRecipeRunSnapshotArtifacts
  snapshotSaveSkippedReason: string | null
}): BrowserRecipeRunRecordArtifact {
  return {
    recipePath: input.recipePath,
    recipeUrl: input.recipe.url,
    recipeTitle: input.recipe.title,
    dryRun: input.dryRun,
    startedAt: input.startedAt,
    finishedAt: input.finishedAt,
    activeBrowserContext: input.activeBrowserContext,
    executableStepCount: input.executionPlan.executableSteps.length,
    executedStepCount: input.stepResults.filter((step) => step.status === 'executed').length,
    readyStepCount: input.stepResults.filter((step) => step.status === 'ready').length,
    missingInputCount: input.executionPlan.missingInputs.length,
    skippedStepCount: input.stepResults.filter(
      (step) => step.status !== 'executed' && step.status !== 'ready'
    ).length,
    requiredInputNames: input.executionPlan.inputNames.requiredInputNames,
    optionalInputNames: input.executionPlan.inputNames.optionalInputNames,
    unusedInputNames: input.executionPlan.unusedInputNames,
    missingInputs: input.executionPlan.missingInputs,
    snapshotArtifacts: input.snapshotArtifacts,
    snapshotSaveSkippedReason: input.snapshotSaveSkippedReason,
    stepResults: input.stepResults,
  }
}

async function writeBrowserRecipeRunRecord(input: {
  ctx: ToolContext
  recipe: BrowserRecipeSkeleton
  runRecord: BrowserRecipeRunRecordArtifact
  currentContext: BrowserSiteContext | null
  dryRun: boolean
  saveRun?: boolean
  runName?: string
}): Promise<{
  runArtifact: BrowserWorkspaceArtifactRecord | null
  runSaveSkippedReason: string | null
}> {
  if (input.dryRun === true) {
    return {
      runArtifact: null,
      runSaveSkippedReason: 'dryRun=true，仅预检，不写入运行记录。',
    }
  }

  if (input.saveRun === false) {
    return {
      runArtifact: null,
      runSaveSkippedReason: null,
    }
  }

  if (!input.currentContext) {
    return {
      runArtifact: null,
      runSaveSkippedReason: '当前没有激活的浏览器网站工区。',
    }
  }

  if (!isSameBrowserOrigin(input.currentContext.url, input.recipe.url)) {
    return {
      runArtifact: null,
      runSaveSkippedReason: 'recipe 执行后已切换到不同网站，未把运行记录写入新的站点工区。',
    }
  }

  const runArtifact = await createArtifactManager(input.ctx).writeArtifact({
    context: input.currentContext,
    kind: 'run',
    format: 'json',
    content: `${JSON.stringify(input.runRecord, null, 2)}\n`,
    name:
      input.runName ||
      `${input.recipe.title || 'recipe'}-${new Date(input.runRecord.finishedAt).toISOString()}-run`,
  })

  return {
    runArtifact,
    runSaveSkippedReason: null,
  }
}

export { buildBrowserRecipeRunRecord, writeBrowserRecipeRunRecord }
export type { BrowserRecipeRunRecordArtifact }
