import type { BrowserRecipeSkeleton } from '@shared/types'

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function buildRecipeRunArtifactName(
  recipe: BrowserRecipeSkeleton,
  runName: string | undefined,
  startedAt: number,
  suffix: string
): string {
  const baseName = runName || `${recipe.title || 'recipe'}-${new Date(startedAt).toISOString()}`
  return `${baseName}-${suffix}`
}

export {
  buildRecipeRunArtifactName,
  getErrorMessage,
}
