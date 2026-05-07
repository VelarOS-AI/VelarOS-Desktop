import { AppError } from '@shared/error'
import type { ToolContext } from '../../ToolTypes'
import { requireActiveBrowserSite } from './BrowserToolContext'
import { isSameBrowserOrigin } from './BrowserRecipeArtifactPathHelper'
import { readCurrentBrowserRecipeSkeleton } from './BrowserRecipeArtifactReader'
import {
  buildRecipeExecutionPlan,
  type BrowserRecipeRunStepResult,
} from './BrowserRecipePlanHelper'
import {
  buildBrowserRecipeRunRecord,
  writeBrowserRecipeRunRecord,
} from './BrowserRecipeRunRecordHelper'
import { saveBrowserRecipeRunSnapshot } from './BrowserRecipeRunSnapshotHelper'
import { executeBrowserRecipeSteps } from './BrowserRecipeStepRunner'

interface RunBrowserRecipeSkeletonInput {
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}

async function runBrowserRecipeSkeleton(input: RunBrowserRecipeSkeletonInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const {
    path,
    inputs,
    maxSteps,
    dryRun,
    stopOnMiss,
    saveRun,
    saveSnapshots,
    runName,
  } = input
  const startedAt = Date.now()
  const { path: recipePath, recipe } = await readCurrentBrowserRecipeSkeleton(path, ctx)
  const providedInputs = inputs ?? {}
  const executionPlan = buildRecipeExecutionPlan(recipe, providedInputs, maxSteps)
  if (executionPlan.missingInputs.length && dryRun !== true) {
    throw new AppError(
      'VALIDATION',
      `recipe 输入缺失：${executionPlan.missingInputs.map((missingInput) => missingInput.name).join(', ')}`
    )
  }
  let beforeSnapshot = null
  let afterSnapshot = null
  let snapshotSaveSkippedReason: string | null = null
  const shouldSaveSnapshots = dryRun !== true && saveSnapshots !== false

  if (shouldSaveSnapshots) {
    const result = await saveBrowserRecipeRunSnapshot({
      ctx,
      recipe,
      runName,
      startedAt,
      suffix: 'before',
      originMismatchMessage: '执行前页面已不在 recipe 同源网站，未保存 before snapshot。',
    })
    beforeSnapshot = result.snapshot
    snapshotSaveSkippedReason = result.skippedReason
  }

  const stepResults: BrowserRecipeRunStepResult[] =
    dryRun === true
      ? [...executionPlan.previewStepResults]
      : await executeBrowserRecipeSteps(
          {
            stepPlan: executionPlan.stepPlan,
            stopOnMiss,
          },
          ctx
        )

  const finishedAt = Date.now()
  const currentContext = ctx.browser.getContext()

  if (shouldSaveSnapshots && currentContext && isSameBrowserOrigin(currentContext.url, recipe.url)) {
    const result = await saveBrowserRecipeRunSnapshot({
      ctx,
      recipe,
      runName,
      startedAt,
      suffix: 'after',
      originMismatchMessage: '执行后页面已切换到不同网站，未保存 after snapshot。',
    })
    afterSnapshot = result.snapshot
    snapshotSaveSkippedReason = snapshotSaveSkippedReason || result.skippedReason
  } else if (shouldSaveSnapshots && currentContext) {
    snapshotSaveSkippedReason =
      snapshotSaveSkippedReason || '执行后页面已切换到不同网站，未保存 after snapshot。'
  }

  const snapshotArtifacts = {
    before: beforeSnapshot?.artifact ?? null,
    after: afterSnapshot?.artifact ?? null,
  }
  const runRecord = buildBrowserRecipeRunRecord({
    recipePath,
    recipe,
    dryRun: dryRun === true,
    startedAt,
    finishedAt,
    activeBrowserContext: currentContext,
    executionPlan,
    stepResults,
    snapshotArtifacts,
    snapshotSaveSkippedReason,
  })
  const { runArtifact, runSaveSkippedReason } = await writeBrowserRecipeRunRecord({
    ctx,
    recipe,
    runRecord,
    currentContext,
    dryRun: dryRun === true,
    saveRun,
    runName,
  })

  return {
    path: recipePath,
    url: recipe.url,
    title: recipe.title,
    executableStepCount: runRecord.executableStepCount,
    executedStepCount: runRecord.executedStepCount,
    readyStepCount: runRecord.readyStepCount,
    missingInputCount: runRecord.missingInputCount,
    skippedStepCount: runRecord.skippedStepCount,
    requiredInputNames: runRecord.requiredInputNames,
    optionalInputNames: runRecord.optionalInputNames,
    unusedInputNames: runRecord.unusedInputNames,
    missingInputs: runRecord.missingInputs,
    dryRun: dryRun === true,
    snapshotArtifacts: runRecord.snapshotArtifacts,
    snapshotSaveSkippedReason,
    runArtifact,
    runSaveSkippedReason,
    stepResults,
  }
}

export { runBrowserRecipeSkeleton }
export type { RunBrowserRecipeSkeletonInput }
