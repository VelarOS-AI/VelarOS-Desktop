import { AppError } from '@shared/error'
import { countOccurrencesFuzzy, fuzzyFindText } from './FuzzyEditEngine'

/** 单次文本替换的约束选项。 */
interface ApplyEditOptions {
  requireUniqueMatch: boolean
}

/** 文本替换后的内容和统计信息。 */
interface ApplyEditResult {
  content: string
  replacements: number
  changed: boolean
}

/** 补丁 hunk 应用后的汇总结果。 */
interface ApplyPatchResult {
  content: string
  replacements: number
  operations: number
  changed: boolean
}

/** exact_text 批量编辑的一条原文/新文映射。 */
interface ApplyExactTextEdit {
  oldText: string
  newText: string
}

/** 多条 exact_text 编辑应用后的结果。 */
interface ApplyExactTextEditsResult {
  content: string
  replacements: number
  changed: boolean
}

/** 补丁中的一个 hunk，search 是旧内容，replace 是新内容。 */
interface WorkspacePatchHunk {
  search: string
  replace: string
}

/** 解析后的文件级补丁动作。 */
interface WorkspacePatchDocumentFile {
  path: string
  kind: 'add' | 'delete' | 'update'
  moveTo?: string
  content?: string
  hunks: WorkspacePatchHunk[]
}

/**
 * 文件编辑辅助器。
 *
 * 这里不读写磁盘，只处理纯文本：解析补丁文档、应用 hunk、精确文本替换、
 * BOM/换行归一化和错误候选摘录。
 */
class WorkspaceEditHelper {
  /**
   * 执行基础字符串替换。
   *
   * requireUniqueMatch=true 时要求 search 只出现一次，避免工具把宽泛片段替换到错误位置。
   */
  private applyReplace(
    content: string,
    search: string,
    replace: string,
    replaceAll: boolean,
    options: ApplyEditOptions
  ): ApplyEditResult {
    const normalizedSearch = this.validateSearchText(search)
    let occurrenceCount = this.countOccurrences(content, normalizedSearch)

    // Fuzzy fallback：精确匹配失败时在归一化空间二次尝试。
    let resolvedSearch = normalizedSearch
    let resolvedContent = content
    let usedFuzzyMatch = false
    if (occurrenceCount === 0) {
      const fuzzyCount = countOccurrencesFuzzy(content, normalizedSearch)
      if (fuzzyCount > 0) {
        const findResult = fuzzyFindText(content, normalizedSearch)
        if (findResult.found && findResult.usedFuzzyMatch) {
          resolvedSearch = normalizedSearch // 替换发生在 contentForReplacement 空间
          resolvedContent = findResult.contentForReplacement
          occurrenceCount = fuzzyCount
          usedFuzzyMatch = true
        }
      }
    }

    if (occurrenceCount === 0) {
      throw new AppError('NOT_FOUND', '文件中未找到目标内容', undefined, {
        candidates: this.buildCandidateExcerpts(content, normalizedSearch),
      })
    }

    if (!replaceAll && options.requireUniqueMatch && occurrenceCount > 1) {
      throw new AppError(
        'VALIDATION',
        '目标内容匹配到多处，请提供更精确的上下文，或显式使用 replaceAll',
        undefined,
        {
          matches: occurrenceCount,
          candidates: this.buildCandidateExcerpts(content, normalizedSearch),
          usedFuzzyMatch,
        }
      )
    }

    const replacements = replaceAll ? occurrenceCount : 1
    const nextContent = replaceAll
      ? resolvedContent.replaceAll(resolvedSearch, replace)
      : resolvedContent.replace(resolvedSearch, replace)
    const changed = nextContent !== content

    if (!changed) {
      throw new AppError(
        'VALIDATION',
        '替换后的内容与当前内容完全一致，未产生实际修改',
        undefined,
        {
          matches: occurrenceCount,
          usedFuzzyMatch,
        }
      )
    }

    return {
      content: nextContent,
      replacements,
      changed,
    }
  }

  /**
   * 解析自定义 patch 文档。
   *
   * 支持 Add File、Delete File、Update File、Move to 和 @@ hunk；
   * 解析阶段只生成结构化动作，不触碰真实文件。
   */
  parsePatchDocument(patch: string): WorkspacePatchDocumentFile[] {
    const lines = patch.replaceAll('\r\n', '\n').split('\n')
    const beginIndex = lines.findIndex((line) => !line.trim().isBlank)
    if (beginIndex === -1 || lines[beginIndex] !== '*** Begin Patch') {
      throw new AppError('VALIDATION', '补丁必须以 "*** Begin Patch" 开始')
    }

    const files: WorkspacePatchDocumentFile[] = []
    let current: WorkspacePatchDocumentFile | null = null
    let hunkLines: string[] | null = null
    let sawEnd = false

    // 遇到新 hunk、新文件或 End Patch 时，把上一段 hunk 收进当前文件动作。
    const flushHunk = (): void => {
      if (!current || !hunkLines) {
        hunkLines = null
        return
      }

      current.hunks.push(this.parseHunk(hunkLines, current.path))
      hunkLines = null
    }

    // 收口当前文件动作，并做最基本的结构完整性校验。
    const flushFile = (): void => {
      flushHunk()
      if (!current) {
        return
      }

      if (current.kind === 'add' && current.content === undefined) {
        current.content = ''
      }

      if (current.kind === 'update' && !current.moveTo && !current.hunks.length) {
        throw new AppError('VALIDATION', `更新补丁缺少 hunk：${current.path}`)
      }

      files.push(current)
      current = null
    }

    for (let index = beginIndex + 1; index < lines.length; index += 1) {
      const line = lines[index]

      if (line === '*** End Patch') {
        flushFile()
        sawEnd = true
        break
      }

      if (line.startsWith('*** Add File: ')) {
        flushFile()
        current = {
          path: this.readPatchPath(line, '*** Add File: '),
          kind: 'add',
          content: '',
          hunks: [],
        }
        continue
      }

      if (line.startsWith('*** Delete File: ')) {
        flushFile()
        current = {
          path: this.readPatchPath(line, '*** Delete File: '),
          kind: 'delete',
          hunks: [],
        }
        continue
      }

      if (line.startsWith('*** Update File: ')) {
        flushFile()
        current = {
          path: this.readPatchPath(line, '*** Update File: '),
          kind: 'update',
          hunks: [],
        }
        continue
      }

      if (!current) {
        if (line.trim().isBlank) {
          continue
        }

        throw new AppError('VALIDATION', `补丁中存在无法识别的行：${line}`)
      }

      if (line.startsWith('*** Move to: ')) {
        if (current.kind !== 'update') {
          throw new AppError('VALIDATION', '只有 Update File 补丁支持 Move to')
        }

        current.moveTo = this.readPatchPath(line, '*** Move to: ')
        continue
      }

      if (line === '@@' || line.startsWith('@@ ')) {
        if (current.kind !== 'update') {
          throw new AppError('VALIDATION', '只有 Update File 补丁支持 hunk')
        }

        flushHunk()
        hunkLines = []
        continue
      }

      if (current.kind === 'add') {
        if (!line.startsWith('+')) {
          throw new AppError('VALIDATION', `新增文件内容行必须以 + 开头：${current.path}`)
        }

        current.content = `${current.content ?? ''}${line.slice(1)}\n`
        continue
      }

      if (current.kind === 'delete') {
        if (!line.trim().isBlank) {
          throw new AppError('VALIDATION', `删除文件补丁不能包含内容行：${current.path}`)
        }
        continue
      }

      if (!hunkLines) {
        throw new AppError('VALIDATION', `更新内容必须放在 @@ hunk 中：${current.path}`)
      }

      hunkLines.push(line)
    }

    if (!sawEnd) {
      throw new AppError('VALIDATION', '补丁必须以 "*** End Patch" 结束')
    }

    if (!files.length) {
      throw new AppError('VALIDATION', '补丁没有包含任何文件操作')
    }

    return files
  }

  /**
   * 把补丁 hunk 依次应用到内容上。
   *
   * 每个 hunk 都要求旧内容唯一匹配；这样补丁失败会比错误替换更早暴露。
   */
  applyPatchDocumentHunks(content: string, hunks: WorkspacePatchHunk[]): ApplyPatchResult {
    let nextContent = content
    let replacements = 0
    let changed = false

    hunks.forEach((hunk) => {
      const result = this.applyReplace(nextContent, hunk.search, hunk.replace, false, {
        requireUniqueMatch: true,
      })
      nextContent = result.content
      replacements += result.replacements
      changed = changed || result.changed
    })

    return {
      content: nextContent,
      replacements,
      operations: hunks.length,
      changed,
    }
  }

  /** 外部文本替换入口；replaceAll=false 时默认要求唯一匹配。 */
  applyTextReplacement(
    content: string,
    search: string,
    replace: string,
    replaceAll: boolean = false
  ): ApplyEditResult {
    return this.applyReplace(content, search, replace, replaceAll, {
      requireUniqueMatch: !replaceAll,
    })
  }

  /**
   * 应用多条 exact_text 编辑。
   *
   * 所有 oldText 先基于原始内容定位并校验唯一，再按位置从后往前替换；
   * 从后往前可以避免前面的替换改变后面匹配位置。
   */
  applyExactTextEdits(
    content: string,
    edits: ApplyExactTextEdit[],
    path: string
  ): ApplyExactTextEditsResult {
    if (!edits.length) {
      throw new AppError('VALIDATION', '精确编辑列表不能为空')
    }

    const normalizedEdits = edits.map((edit) => ({
      oldText: this.normalizeToLf(edit.oldText),
      newText: this.normalizeToLf(edit.newText),
    }))

    const matchedEdits = normalizedEdits.map((edit, index) => {
      if (edit.oldText.length === 0) {
        throw new AppError('VALIDATION', `精确编辑 oldText 不能为空：${path}`)
      }

      // 先尝试精确匹配
      let resolvedOldText = edit.oldText
      let occurrences = this.countOccurrences(content, resolvedOldText)

      // Fuzzy fallback：精确匹配失败时用 fuzzyFindText 在归一化空间定位。
      if (occurrences === 0) {
        const findResult = fuzzyFindText(content, edit.oldText)
        if (findResult.found) {
          // 替换将在 contentForReplacement 空间进行，需同步更新 resolvedOldText
          resolvedOldText = findResult.usedFuzzyMatch
            ? content.slice(findResult.index, findResult.index + findResult.matchLength)
            : edit.oldText
          occurrences = countOccurrencesFuzzy(content, edit.oldText)
        }
      }

      if (occurrences === 0) {
        const previewText = edit.oldText.slice(0, 80).replace(/\n/g, '↵')
        throw new AppError('NOT_FOUND', `文件中未找到精确编辑目标（编辑 #${index}，文件 ${path}）\n  kind: exact_text\n  oldText 前 80 字符: "${previewText}"`, undefined, {
          editIndex: index,
          candidates: this.buildCandidateExcerpts(content, edit.oldText),
        })
      }

      if (occurrences > 1) {
        const previewText = edit.oldText.slice(0, 80).replace(/\n/g, '↵')
        throw new AppError(
          'VALIDATION',
          `精确编辑目标匹配到多处（${occurrences} 处），请提供更小且唯一的上下文（编辑 #${index}，文件 ${path}）\n  kind: exact_text\n  oldText 前 80 字符: "${previewText}"`,
          undefined,
          {
            editIndex: index,
            matches: occurrences,
            candidates: this.buildCandidateExcerpts(content, edit.oldText),
          }
        )
      }

      return {
        editIndex: index,
        matchIndex: content.indexOf(resolvedOldText),
        matchLength: resolvedOldText.length,
        resolvedOldText,
        newText: edit.newText,
      }
    })

    // 位置排序后可以检测两个编辑块是否重叠。
    matchedEdits.sort((left, right) => left.matchIndex - right.matchIndex)
    for (let index = 1; index < matchedEdits.length; index += 1) {
      const previous = matchedEdits[index - 1]
      const current = matchedEdits[index]
      if (previous.matchIndex + previous.matchLength > current.matchIndex) {
        throw new AppError(
          'VALIDATION',
          `编辑块 ${previous.editIndex} 和 ${current.editIndex} 的范围重叠：${path}`
        )
      }
    }

    // 从后往前替换，避免前面的替换改变后面的偏移量。
    let nextContent = content
    for (let index = matchedEdits.length - 1; index >= 0; index -= 1) {
      const edit = matchedEdits[index]
      const before = nextContent.slice(0, edit.matchIndex)
      const after = nextContent.slice(edit.matchIndex + edit.matchLength)
      nextContent = before + edit.newText + after
    }

    if (nextContent === content) {
      throw new AppError('VALIDATION', `精确编辑后的内容与当前内容完全一致：${path}`)
    }

    return {
      content: nextContent,
      replacements: matchedEdits.length,
      changed: true,
    }
  }

  /** 拆出 UTF-8 BOM，写回时可以保留原文件风格。 */
  stripBom(content: string): { bom: string; text: string } {
    return content.startsWith('\uFEFF')
      ? { bom: '\uFEFF', text: content.slice(1) }
      : { bom: '', text: content }
  }

  /** 粗略判断文件主要换行风格，默认使用 LF。 */
  detectLineEnding(content: string): '\n' | '\r\n' {
    const crlfIndex = content.indexOf('\r\n')
    const lfIndex = content.indexOf('\n')
    if (lfIndex === -1 || crlfIndex === -1) {
      return '\n'
    }

    return crlfIndex <= lfIndex ? '\r\n' : '\n'
  }

  /** 把 CRLF/CR 都归一化成 LF，便于补丁和行替换按同一种规则计算。 */
  normalizeToLf(text: string): string {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  }

  /** 写回前恢复目标换行风格。 */
  restoreLineEndings(text: string, ending: '\n' | '\r\n'): string {
    return ending === '\r\n' ? text.replace(/\n/g, '\r\n') : text
  }

  /**
   * 把 hunk 行转换成 search/replace 两段文本。
   *
   * 空格行是上下文，减号行只进入 search，加号行只进入 replace。
   */
  private parseHunk(lines: string[], path: string): WorkspacePatchHunk {
    if (!lines.length) {
      throw new AppError('VALIDATION', `空 hunk：${path}`)
    }

    let search = ''
    let replace = ''
    let hasChange = false

    lines.forEach((line) => {
      const marker = line[0]
      const text = line.slice(1)

      if (marker === ' ') {
        search += `${text}\n`
        replace += `${text}\n`
        return
      }

      if (marker === '-') {
        search += `${text}\n`
        hasChange = true
        return
      }

      if (marker === '+') {
        replace += `${text}\n`
        hasChange = true
        return
      }

      throw new AppError('VALIDATION', `hunk 行必须以空格、+ 或 - 开头：${path}`)
    })

    if (!hasChange) {
      throw new AppError('VALIDATION', `hunk 没有实际改动：${path}`)
    }

    return { search, replace }
  }

  /** 从补丁头行读取路径，并拒绝空路径。 */
  private readPatchPath(line: string, prefix: string): string {
    const path = line.slice(prefix.length).trim()
    if (path.isBlank) {
      throw new AppError('VALIDATION', '补丁文件路径不能为空')
    }
    return path
  }

  /** 替换目标不能为空，否则会造成不可控的大范围替换。 */
  private validateSearchText(search: string): string {
    if (search.isBlank) {
      throw new AppError('VALIDATION', '替换内容不能为空')
    }

    return search
  }

  /** 统计 search 在 content 中出现次数。 */
  private countOccurrences(content: string, search: string): number {
    return content.split(search).length - 1
  }

  /**
   * 构造候选行摘录。
   *
   * 当精确匹配失败时，用 search 的第一行寻找相近位置，帮助模型重新补全上下文。
   */
  private buildCandidateExcerpts(
    content: string,
    search: string
  ): Array<{
    line: number
    column: number
    excerpt: string
  }> {
    const firstLine = search.split('\n')[0] ?? search
    if (firstLine.isBlank) {
      return []
    }

    const candidates: Array<{ line: number; column: number; excerpt: string }> = []
    const lines = content.split('\n')

    lines.forEach((line, index) => {
      const column = line.indexOf(firstLine)
      if (column === -1 || candidates.length >= 8) {
        return
      }

      candidates.push({
        line: index + 1,
        column: column + 1,
        excerpt: line.trim(),
      })
    })

    return candidates
  }
}

export { WorkspaceEditHelper }
export type { WorkspacePatchDocumentFile }
