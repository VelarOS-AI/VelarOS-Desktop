import type { ToolContext } from '../../ToolTypes'
import { getActiveBrowserContext } from './BrowserToolContext'
import {
  requirePageSnapshotPath,
  requireRecipePath,
  requireRunPath,
  requireSameBrowserOrigin,
} from './BrowserRecipeArtifactPathHelper'
import {
  parseBrowserPageSnapshot,
  parseBrowserRecipeRunRecord,
  parseRecipeSkeleton,
} from './BrowserRecipeParser'

/** 读取当前站点 recipes/ 下的 recipe skeleton，并做同源校验。 */
async function readCurrentBrowserRecipeSkeleton(inputPath: string, ctx: ToolContext) {
  // 路径先规范到 recipes/*.json，防止任意文件读取。
  const recipePath = requireRecipePath(inputPath)
  const file = await ctx.browser.readFile(recipePath, 1, undefined, 200000)
  const recipe = parseRecipeSkeleton(recipePath, file.content)
  const context = getActiveBrowserContext(ctx)
  // recipe 只能在它生成时所属的同一 origin 下执行或预览。
  requireSameBrowserOrigin(recipe.url, context.url, 'recipe')

  return {
    path: recipePath,
    recipe,
    context,
  }
}

/** 读取当前站点 pages/ 下的页面快照，并做同源校验。 */
async function readCurrentBrowserPageSnapshot(inputPath: string, ctx: ToolContext) {
  const snapshotPath = requirePageSnapshotPath(inputPath)
  const file = await ctx.browser.readFile(snapshotPath, 1, undefined, 500000)
  const inspection = parseBrowserPageSnapshot(snapshotPath, file.content)
  const context = getActiveBrowserContext(ctx)
  // 快照属于特定网站，不能拿别的网站快照生成当前站点 recipe。
  requireSameBrowserOrigin(inspection.url, context.url, '页面快照')

  return {
    path: snapshotPath,
    inspection,
    context,
  }
}

/** 读取当前站点 runs/ 下的运行记录，并做同源校验。 */
async function readCurrentBrowserRecipeRunRecord(inputPath: string, ctx: ToolContext) {
  const runPath = requireRunPath(inputPath)
  const file = await ctx.browser.readFile(runPath, 1, undefined, 500000)
  const run = parseBrowserRecipeRunRecord(runPath, file.content)
  const context = getActiveBrowserContext(ctx)
  // 运行记录中的 recipeUrl 必须仍属于当前站点。
  requireSameBrowserOrigin(run.recipeUrl, context.url, '运行记录')

  return {
    path: runPath,
    run,
    context,
  }
}

export {
  readCurrentBrowserPageSnapshot,
  readCurrentBrowserRecipeRunRecord,
  readCurrentBrowserRecipeSkeleton,
}
