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

/** recipe skeleton 可选预设模板。 */
type BrowserRecipeTemplate = 'login' | 'search' | 'pagination' | 'form_submit'

/** 从当前页面生成 recipe skeleton 的入参。 */
interface GenerateBrowserRecipeSkeletonInput {
  /** recipe artifact 名称。 */
  name?: string
  /** 是否同步保存当前页面 snapshot。 */
  saveSnapshot?: boolean
  /** snapshot artifact 名称。 */
  snapshotName?: string
  /** 是否覆盖同名 snapshot。 */
  overwriteSnapshot?: boolean
  /** inspect 当前页面时最多读取多少正文。 */
  maxTextChars?: number
  /** 是否覆盖同名 recipe。 */
  overwrite?: boolean
  /** 可选预设模板。 */
  template?: BrowserRecipeTemplate
}

/** 从已保存 snapshot 生成 recipe skeleton 的入参。 */
interface GenerateBrowserRecipeSkeletonFromSnapshotInput {
  /** pages/xxx.json 快照路径。 */
  path: string
  /** recipe artifact 名称。 */
  name?: string
  /** 是否覆盖同名 recipe。 */
  overwrite?: boolean
  /** 可选预设模板。 */
  template?: BrowserRecipeTemplate
}

/** 读取并预览 recipe skeleton 的入参。 */
interface ReadBrowserRecipeSkeletonInput {
  /** recipes/xxx.json 路径。 */
  path: string
  /** 用于预览 fill_field 是否 ready 的输入值。 */
  inputs?: Record<string, string>
  /** 最多预览多少个可执行步骤。 */
  maxSteps?: number
}

/** 读取 run record 的入参。 */
interface ReadBrowserRecipeRunInput {
  /** runs/xxx.json 路径。 */
  path: string
}

/** 基于历史 run record 重跑 recipe 的入参。 */
interface RerunBrowserRecipeFromRunInput {
  /** runs/xxx.json 路径。 */
  path: string
  /** 重跑时重新提供的输入；历史 run 不保存敏感输入值。 */
  inputs?: Record<string, string>
  /** 最多执行多少个步骤。 */
  maxSteps?: number
  /** 是否只预检不执行页面动作。 */
  dryRun?: boolean
  /** target 未命中时是否停止。 */
  stopOnMiss?: boolean
  /** 是否保存新的 run record。 */
  saveRun?: boolean
  /** 是否保存 before/after 快照。 */
  saveSnapshots?: boolean
  /** 新 run artifact 名称。 */
  runName?: string
}

/** 基于当前页面检查结果生成 recipe skeleton，并可同步保存页面快照。 */
async function generateBrowserRecipeSkeleton(
  input: GenerateBrowserRecipeSkeletonInput,
  ctx: ToolContext
) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  // 先检查当前页面，recipe skeleton 的候选步骤来自页面结构。
  const inspection = await ctx.browser.inspectPage({
    maxTextChars: input.maxTextChars,
  })
  const context = getActiveBrowserContext(ctx)
  const artifactManager = createArtifactManager(ctx)
  // 默认保存 source snapshot，方便后续从固定页面结构复现 recipe 生成。
  const sourceSnapshot =
    input.saveSnapshot === false
      ? null
      : await artifactManager.savePageSnapshot({
          context,
          inspection,
          name: input.snapshotName,
          overwrite: input.overwriteSnapshot ?? true,
        })
  // skeleton 写入 recipes/，并记录 sourceSnapshotPath 便于追溯。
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

/** 从历史 page snapshot 生成 recipe skeleton，不重新访问页面。 */
async function generateBrowserRecipeSkeletonFromSnapshot(
  input: GenerateBrowserRecipeSkeletonFromSnapshotInput,
  ctx: ToolContext
) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  // 读取 snapshot 时会校验路径和同源，避免跨网站复用页面结构。
  const {
    path: snapshotPath,
    inspection,
    context,
  } = await readCurrentBrowserPageSnapshot(input.path, ctx)
  return createArtifactManager(ctx).saveRecipeSkeleton({
    context,
    inspection,
    sourceSnapshotPath: snapshotPath,
    name: input.name,
    overwrite: input.overwrite,
    template: input.template,
  })
}

/** 读取 recipe skeleton，并构建只读执行预览。 */
async function readBrowserRecipeSkeleton(input: ReadBrowserRecipeSkeletonInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  const { path: recipePath, recipe } = await readCurrentBrowserRecipeSkeleton(input.path, ctx)
  // buildRecipeExecutionPlan 不执行页面动作，只解析哪些步骤可执行/缺输入/会跳过。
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

/** 读取 run record，并返回便于模型摘要查看的 summary。 */
async function readBrowserRecipeRun(input: ReadBrowserRecipeRunInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  // run record 同样必须来自当前站点 runs/ 目录，并通过同源校验。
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

/** 从历史 run record 找到 recipePath 并重新执行对应 recipe。 */
async function rerunBrowserRecipeFromRun(input: RerunBrowserRecipeFromRunInput, ctx: ToolContext) {
  ctx.abortSignal.throwIfAborted()
  requireActiveBrowserSite(ctx)

  // 历史 run 不保存输入值，调用方必须重新通过 input.inputs 传入。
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
