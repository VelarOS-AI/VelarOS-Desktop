import { AppError } from '@shared/error'

interface ApplyEditOptions {
  requireUniqueMatch: boolean
}

interface ApplyEditResult {
  content: string
  replacements: number
  changed: boolean
}

interface ApplyPatchResult {
  content: string
  replacements: number
  operations: number
  changed: boolean
}

interface ApplyExactTextEdit {
  oldText: string
  newText: string
}

interface ApplyExactTextEditsResult {
  content: string
  replacements: number
  changed: boolean
}

interface WorkspacePatchHunk {
  search: string
  replace: string
}

interface WorkspacePatchDocumentFile {
  path: string
  kind: 'add' | 'delete' | 'update'
  moveTo?: string
  content?: string
  hunks: WorkspacePatchHunk[]
}

class WorkspaceEditHelper {
  private applyReplace(
    content: string,
    search: string,
    replace: string,
    replaceAll: boolean,
    options: ApplyEditOptions
  ): ApplyEditResult {
    const normalizedSearch = this.validateSearchText(search)
    const occurrenceCount = this.countOccurrences(content, normalizedSearch)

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
        }
      )
    }

    const replacements = replaceAll ? occurrenceCount : 1
    const nextContent = replaceAll
      ? content.replaceAll(normalizedSearch, replace)
      : content.replace(normalizedSearch, replace)
    const changed = nextContent !== content

    if (!changed) {
      throw new AppError('VALIDATION', '替换后的内容与当前内容完全一致，未产生实际修改', undefined, {
        matches: occurrenceCount,
      })
    }

    return {
      content: nextContent,
      replacements,
      changed,
    }
  }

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

    const flushHunk = (): void => {
      if (!current || !hunkLines) {
        hunkLines = null
        return
      }

      current.hunks.push(this.parseHunk(hunkLines, current.path))
      hunkLines = null
    }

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

      const occurrences = this.countOccurrences(content, edit.oldText)
      if (occurrences === 0) {
        throw new AppError('NOT_FOUND', `文件中未找到精确编辑目标：${path}`, undefined, {
          editIndex: index,
          candidates: this.buildCandidateExcerpts(content, edit.oldText),
        })
      }

      if (occurrences > 1) {
        throw new AppError(
          'VALIDATION',
          `精确编辑目标匹配到多处，请提供更小且唯一的上下文：${path}`,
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
        matchIndex: content.indexOf(edit.oldText),
        matchLength: edit.oldText.length,
        newText: edit.newText,
      }
    })

    matchedEdits.sort((left, right) => left.matchIndex - right.matchIndex)
    for (let index = 1; index < matchedEdits.length; index += 1) {
      const previous = matchedEdits[index - 1]
      const current = matchedEdits[index]
      if (previous.matchIndex + previous.matchLength > current.matchIndex) {
        throw new AppError(
          'VALIDATION',
          `精确编辑区域发生重叠：edits[${previous.editIndex}] 与 edits[${current.editIndex}]，请合并成一个编辑块`
        )
      }
    }

    let nextContent = content
    for (let index = matchedEdits.length - 1; index >= 0; index -= 1) {
      const edit = matchedEdits[index]
      nextContent =
        nextContent.slice(0, edit.matchIndex) +
        edit.newText +
        nextContent.slice(edit.matchIndex + edit.matchLength)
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

  stripBom(content: string): { bom: string; text: string } {
    return content.startsWith('\uFEFF')
      ? { bom: '\uFEFF', text: content.slice(1) }
      : { bom: '', text: content }
  }

  detectLineEnding(content: string): '\n' | '\r\n' {
    const crlfIndex = content.indexOf('\r\n')
    const lfIndex = content.indexOf('\n')
    if (lfIndex === -1 || crlfIndex === -1) {
      return '\n'
    }

    return crlfIndex <= lfIndex ? '\r\n' : '\n'
  }

  normalizeToLf(text: string): string {
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  }

  restoreLineEndings(text: string, ending: '\n' | '\r\n'): string {
    return ending === '\r\n' ? text.replace(/\n/g, '\r\n') : text
  }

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

  private readPatchPath(line: string, prefix: string): string {
    const path = line.slice(prefix.length).trim()
    if (path.isBlank) {
      throw new AppError('VALIDATION', '补丁文件路径不能为空')
    }
    return path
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
