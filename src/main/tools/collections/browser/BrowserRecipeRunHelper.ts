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

/** 执行 recipe skeleton 的入参。 */
interface RunBrowserRecipeSkeletonInput {
  /** recipes/xxx.json 路径。 */
  path: string
  /** recipe input.name -> 输入值。 */
  inputs?: Record<string, string>
  /** 最多执行多少个可执行步骤。 */
  maxSteps?: number
  /** 只预检，不执行页面动作、不写 run record。 */
  dryRun?: boolean
  /** target 未命中时是否立即停止。 */
  stopOnMiss?: boolean
  /** 是否保存 runs/ 运行记录。 */
  saveRun?: boolean
  /** 是否保存 before/after 页面快照。 */
  saveSnapshots?: boolean
  /** run/snapshot artifact 名称前缀。 */
  runName?: string
}

/** 读取、预检并执行 browser recipe skeleton。 */
async function runBrowserRecipeSkeleton(input: RunBrowserRecipeSkeletonInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { path, inputs, maxSteps, dryRun, stopOnMiss, saveRun, saveSnapshots, runName } = input
  const startedAt = Date.now()
  // 读取 recipe 时会校验路径在 recipes/ 下，并确认 recipe 属于当前站点 origin。
  const { path: recipePath, recipe } = await readCurrentBrowserRecipeSkeleton(path, ctx)
  const providedInputs = inputs ?? {}
  // 真实执行和 dryRun 都先构建计划，统一处理输入缺失、条件和 maxSteps。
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

  // 真实执行前保存 before snapshot，方便比较自动化前后页面。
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

  // dryRun 只返回预览；真实执行才会逐步调用 browser.performTargetAction。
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

  // 执行后仍在同源站点时保存 after snapshot；跨站跳转时不写入新站点工区。
  if (
    shouldSaveSnapshots &&
    currentContext &&
    isSameBrowserOrigin(currentContext.url, recipe.url)
  ) {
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
  // 汇总执行计划、步骤结果和 snapshot 元数据，作为 runs/ 的持久化内容。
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
  // dryRun/saveRun=false/跨 origin 都可能跳过写 run record，并返回原因。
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
