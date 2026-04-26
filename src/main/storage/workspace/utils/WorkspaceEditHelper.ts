import type { WorkspacePatchOperation } from '@shared/types'
import { AppError } from '@shared/error'

interface ApplyEditOptions {
  requireUniqueMatch: boolean
}

interface ApplyEditResult {
  content: string
  replacements: number
}

interface ApplyPatchResult {
  content: string
  replacements: number
  operations: number
}

class WorkspaceEditHelper {
  applyReplace(
    content: string,
    search: string,
    replace: string,
    replaceAll: boolean,
    options: ApplyEditOptions,
  ): ApplyEditResult {
    const normalizedSearch = this.validateSearchText(search)
    const occurrenceCount = this.countOccurrences(content, normalizedSearch)

    if (occurrenceCount === 0) {
      throw new AppError('NOT_FOUND', '文件中未找到目标内容')
    }

    if (!replaceAll && options.requireUniqueMatch && occurrenceCount > 1) {
      throw new AppError(
        'VALIDATION',
        '目标内容匹配到多处，请提供更精确的上下文，或显式使用 replaceAll',
      )
    }

    const replacements = replaceAll ? occurrenceCount : 1
    const nextContent = replaceAll
      ? content.replaceAll(normalizedSearch, replace)
      : content.replace(normalizedSearch, replace)

    return {
      content: nextContent,
      replacements,
    }
  }

  applyPatch(content: string, operations: WorkspacePatchOperation[]): ApplyPatchResult {
    if (!operations.length) {
      throw new AppError('VALIDATION', '补丁操作不能为空')
    }

    let nextContent = content
    let totalReplacements = 0

    for (const operation of operations) {
      const result = this.applyReplace(
        nextContent,
        operation.search,
        operation.replace,
        operation.replaceAll ?? false,
        { requireUniqueMatch: true },
      )
      nextContent = result.content
      totalReplacements += result.replacements
    }

    return {
      content: nextContent,
      replacements: totalReplacements,
      operations: operations.length,
    }
  }

  private validateSearchText(search: string): string {
    if (search.isBlank) {
      throw new AppError('VALIDATION', '替换内容不能为空')
    }

    return search
  }

  private countOccurrences(content: string, search: string): number {
    return content.split(search).length - 1
  }
}

export { WorkspaceEditHelper }
