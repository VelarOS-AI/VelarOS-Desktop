import type { ToolContext } from '../../ToolTypes'
import {
  createArtifactManager,
  getActiveBrowserContext,
  requireActiveBrowserSite,
} from './BrowserToolContext'
import {
  readCurrentBrowserPageSnapshot,
  readCurrentBrowserRecipeRunRecord,
  readCurrentBrowserRecipeSkeleton,
} from './BrowserRecipeArtifactReader'
import { buildRecipeExecutionPlan } from './BrowserRecipePlanHelper'
import { runBrowserRecipeSkeleton } from './BrowserRecipeRunHelper'

type BrowserRecipeTemplate = 'login' | 'search' | 'pagination' | 'form_submit'

interface GenerateBrowserRecipeSkeletonInput {
  name?: string
  saveSnapshot?: boolean
  snapshotName?: string
  overwriteSnapshot?: boolean
  maxTextChars?: number
  overwrite?: boolean
  template?: BrowserRecipeTemplate
}

interface GenerateBrowserRecipeSkeletonFromSnapshotInput {
  path: string
  name?: string
  overwrite?: boolean
  template?: BrowserRecipeTemplate
}

interface ReadBrowserRecipeSkeletonInput {
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
}

interface ReadBrowserRecipeRunInput {
  path: string
}

interface RerunBrowserRecipeFromRunInput {
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}

async function generateBrowserRecipeSkeleton(
  input: GenerateBrowserRecipeSkeletonInput,
  ctx: ToolContext
) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const inspection = await ctx.browser.inspectPage({
    maxTextChars: input.maxTextChars,
  })
  const context = getActiveBrowserContext(ctx)
  const artifactManager = createArtifactManager(ctx)
  const sourceSnapshot =
    input.saveSnapshot === false
      ? null
      : await artifactManager.savePageSnapshot({
          context,
          inspection,
          name: input.snapshotName,
          overwrite: input.overwriteSnapshot ?? true,
        })
  const recipeSkeleton = await artifactManager.saveRecipeSkeleton({
    context,
    inspection,
    sourceSnapshotPath: sourceSnapshot?.artifact.relativePath ?? null,
    name: input.name,
    overwrite: input.overwrite,
    template: input.template,
  })

  return {
    ...recipeSkeleton,
    sourceSnapshot,
  }
}

async function generateBrowserRecipeSkeletonFromSnapshot(
  input: GenerateBrowserRecipeSkeletonFromSnapshotInput,
  ctx: ToolContext
) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { path: snapshotPath, inspection, context } = await readCurrentBrowserPageSnapshot(
    input.path,
    ctx
  )
  return createArtifactManager(ctx).saveRecipeSkeleton({
    context,
    inspection,
    sourceSnapshotPath: snapshotPath,
    name: input.name,
    overwrite: input.overwrite,
    template: input.template,
  })
}

async function readBrowserRecipeSkeleton(input: ReadBrowserRecipeSkeletonInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { path: recipePath, recipe } = await readCurrentBrowserRecipeSkeleton(input.path, ctx)
  const executionPlan = buildRecipeExecutionPlan(recipe, input.inputs ?? {}, input.maxSteps)

  return {
    path: recipePath,
    recipe,
    summary: {
      url: recipe.url,
      title: recipe.title,
      sourceSnapshotPath: recipe.sourceSnapshotPath,
      inputCount: recipe.inputs?.length ?? 0,
      requiredInputNames: executionPlan.inputNames.requiredInputNames,
      optionalInputNames: executionPlan.inputNames.optionalInputNames,
      executableStepCount: executionPlan.executableSteps.length,
      previewStepCount: executionPlan.previewStepResults.length,
      readyStepCount: executionPlan.readyStepCount,
      missingInputCount: executionPlan.missingInputCount,
      skippedStepCount: executionPlan.skippedStepCount,
      unusedInputNames: executionPlan.unusedInputNames,
      missingInputs: executionPlan.missingInputs,
    },
    stepResults: executionPlan.previewStepResults,
  }
}

async function readBrowserRecipeRun(input: ReadBrowserRecipeRunInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { path: runPath, run } = await readCurrentBrowserRecipeRunRecord(input.path, ctx)

  return {
    path: runPath,
    run,
    summary: {
      recipePath: run.recipePath,
      recipeUrl: run.recipeUrl,
      recipeTitle: run.recipeTitle,
      dryRun: run.dryRun,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      executableStepCount: run.executableStepCount,
      executedStepCount: run.executedStepCount,
      skippedStepCount: run.skippedStepCount,
      requiredInputNames: run.requiredInputNames,
      optionalInputNames: run.optionalInputNames,
      missingInputs: run.missingInputs,
    },
  }
}

async function rerunBrowserRecipeFromRun(input: RerunBrowserRecipeFromRunInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { run } = await readCurrentBrowserRecipeRunRecord(input.path, ctx)

  return runBrowserRecipeSkeleton(
    {
      path: run.recipePath,
      inputs: input.inputs,
      maxSteps: input.maxSteps,
      dryRun: input.dryRun,
      stopOnMiss: input.stopOnMiss,
      saveRun: input.saveRun,
      saveSnapshots: input.saveSnapshots,
      runName: input.runName ?? `${run.recipeTitle || 'recipe'}-rerun`,
    },
    ctx
  )
}

export {
  generateBrowserRecipeSkeleton,
  generateBrowserRecipeSkeletonFromSnapshot,
  readBrowserRecipeRun,
  readBrowserRecipeSkeleton,
  rerunBrowserRecipeFromRun,
}
