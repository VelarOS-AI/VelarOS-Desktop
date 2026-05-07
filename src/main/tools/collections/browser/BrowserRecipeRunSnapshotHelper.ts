import type { BrowserRecipeSkeleton } from '@shared/types'
import type { BrowserWorkspaceArtifactManager } from '../../../infrastructure/browser'
import type { ToolContext } from '../../ToolTypes'
import {
  createArtifactManager,
  getActiveBrowserContext,
} from './BrowserToolContext'
import { isSameBrowserOrigin } from './BrowserRecipeArtifactPathHelper'
import {
  buildRecipeRunArtifactName,
  getErrorMessage,
} from './BrowserRecipeToolHelper'

type BrowserRecipeRunSnapshot = Awaited<
  ReturnType<BrowserWorkspaceArtifactManager['savePageSnapshot']>
>

interface SaveBrowserRecipeRunSnapshotInput {
  ctx: ToolContext
  recipe: BrowserRecipeSkeleton
  runName?: string
  startedAt: number
  suffix: 'before' | 'after'
  originMismatchMessage: string
}

async function saveBrowserRecipeRunSnapshot(
  input: SaveBrowserRecipeRunSnapshotInput
): Promise<{
  snapshot: BrowserRecipeRunSnapshot | null
  skippedReason: string | null
}> {
  try {
    const inspection = await input.ctx.browser.inspectPage({
      maxTextChars: 20_000,
    })
    const context = getActiveBrowserContext(input.ctx)
    if (!isSameBrowserOrigin(context.url, input.recipe.url)) {
      return {
        snapshot: null,
        skippedReason: input.originMismatchMessage,
      }
    }

    const snapshot = await createArtifactManager(input.ctx).savePageSnapshot({
      context,
      inspection,
      name: buildRecipeRunArtifactName(
        input.recipe,
        input.runName,
        input.startedAt,
        input.suffix
      ),
      overwrite: true,
    })

    return {
      snapshot,
      skippedReason: null,
    }
  } catch (error) {
    return {
      snapshot: null,
      skippedReason: `保存 ${input.suffix} snapshot 失败：${getErrorMessage(error)}`,
    }
  }
}

export { saveBrowserRecipeRunSnapshot }
