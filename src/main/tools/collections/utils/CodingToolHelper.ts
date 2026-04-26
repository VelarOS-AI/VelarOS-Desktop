import type { ToolContext } from '../../ToolTypes'

class CodingToolHelper {
  async resolveChangedPaths(
    ctx: ToolContext,
    changedPaths?: string[],
    cwd?: string,
  ): Promise<string[]> {
    if (changedPaths?.length) {
      return Array.from(new Set(changedPaths))
    }

    const snapshot = ctx.codingSession.getSnapshot()
    if (!cwd && snapshot.modifiedPaths.length) {
      return snapshot.modifiedPaths
    }

    const changedEntries = cwd
      ? await ctx.workspace.runInDirectory(cwd, () => ctx.workspace.listChangedFiles())
      : await ctx.workspace.listChangedFiles()
    return changedEntries.map((entry) => entry.path)
  }

  limitResults<T>(
    items: T[],
    limit: number,
  ): { results: T[]; truncated: boolean } {
    return {
      results: items.slice(0, limit),
      truncated: items.length > limit,
    }
  }

  splitResults<T extends object, TCompact extends object>(
    items: T[],
    fullCount: number,
    formatCompact: (item: T) => TCompact,
  ): { results: Array<T | TCompact>; truncated: boolean } {
    if (items.length <= fullCount) {
      return {
        results: items,
        truncated: false,
      }
    }

    return {
      results: [
        ...items.slice(0, fullCount),
        ...items.slice(fullCount).map(formatCompact),
      ],
      truncated: true,
    }
  }
}

const codingToolHelper = new CodingToolHelper()

export { CodingToolHelper, codingToolHelper }
