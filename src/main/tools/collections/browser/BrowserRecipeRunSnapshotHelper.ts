import type { BrowserRecipeSkeleton } from '@shared/types'
import type { BrowserWorkspaceArtifactManager } from '../../../infrastructure/browser'
import type { ToolContext } from '../../ToolTypes'
import { createArtifactManager, getActiveBrowserContext } from './BrowserToolContext'
import { isSameBrowserOrigin } from './BrowserRecipeArtifactPathHelper'
import { buildRecipeRunArtifactName, getErrorMessage } from './BrowserRecipeToolHelper'

/** ArtifactManager.savePageSnapshot 的返回类型。 */
type BrowserRecipeRunSnapshot = Awaited<
  ReturnType<BrowserWorkspaceArtifactManager['savePageSnapshot']>
>

/** 保存 recipe 执行前/后快照的入参。 */
interface SaveBrowserRecipeRunSnapshotInput {
  /** 工具上下文。 */
  ctx: ToolContext
  /** 当前执行的 recipe。 */
  recipe: BrowserRecipeSkeleton
  /** 可选 run 名称前缀。 */
  runName?: string
  /** run 开始时间，用于稳定命名。 */
  startedAt: number
  /** before 或 after。 */
  suffix: 'before' | 'after'
  /** 当前页面和 recipe 不同源时返回的说明。 */
  originMismatchMessage: string
}

/** 保存 recipe run 的 before/after 页面快照，失败时返回 skippedReason 而不抛错。 */
async function saveBrowserRecipeRunSnapshot(input: SaveBrowserRecipeRunSnapshotInput): Promise<{
  snapshot: BrowserRecipeRunSnapshot | null
  skippedReason: string | null
}> {
  try {
    // 快照基于当前页面 inspect 结果，避免只记录截图而缺少结构化信息。
    const inspection = await input.ctx.browser.inspectPage({
      maxTextChars: 20_000,
    })
    const context = getActiveBrowserContext(input.ctx)
    // recipe run 快照只能保存在 recipe 所属 origin，防止跨站写错目录。
    if (!isSameBrowserOrigin(context.url, input.recipe.url)) {
      return {
        snapshot: null,
        skippedReason: input.originMismatchMessage,
      }
    }

    // before/after 使用同一命名策略，便于在 pages/ 中成对查找。
    const snapshot = await createArtifactManager(input.ctx).savePageSnapshot({
      context,
      inspection,
      name: buildRecipeRunArtifactName(input.recipe, input.runName, input.startedAt, input.suffix),
      overwrite: true,
    })

    return {
      snapshot,
      skippedReason: null,
    }
  } catch (error) {
    // 快照失败不应阻断 recipe 执行结果返回，只记录可读原因。
    return {
      snapshot: null,
      skippedReason: `保存 ${input.suffix} snapshot 失败：${getErrorMessage(error)}`,
    }
  }
}

export { saveBrowserRecipeRunSnapshot }
