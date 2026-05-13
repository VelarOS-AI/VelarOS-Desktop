import type { BrowserRecipeSkeleton } from '@velaros/core/types'

/** 把未知错误转换成稳定字符串，用于 run/snapshot skippedReason。 */
function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 构建 recipe run 相关 artifact 名称。 */
function buildRecipeRunArtifactName(
  recipe: BrowserRecipeSkeleton,
  runName: string | undefined,
  startedAt: number,
  suffix: string
): string {
  // runName 显式传入时优先；否则用 recipe title + ISO 时间生成可追溯名称。
  const baseName = runName || `${recipe.title || 'recipe'}-${new Date(startedAt).toISOString()}`
  return `${baseName}-${suffix}`
}

export { buildRecipeRunArtifactName, getErrorMessage }
