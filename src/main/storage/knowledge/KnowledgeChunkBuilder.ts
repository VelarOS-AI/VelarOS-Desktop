import { MemoryConfig } from '@shared/constants/storage'
import type { WorkspaceCodeSymbol } from '@shared/types'
import type { KnowledgeRecord } from '../../domain/knowledge/KnowledgeTypes'
import { WorkspaceCodeHelper } from '../workspace/utils/WorkspaceCodeHelper'

export interface KnowledgeChunk {
  index: number
  content: string
}

interface CodeChunkSection {
  label: string
  content: string
}

const INDEX_SOURCE_VERSION = 'knowledge-chunk-builder:v2'
const CODE_CHUNK_MAX_LINES = 80
const CODE_CHUNK_MAX_SYMBOLS = 18

class KnowledgeChunkBuilder {
  private readonly workspaceCodeHelper = new WorkspaceCodeHelper()

  getIndexRuntimeKey(runtime: { provider: string; model: string }): string {
    return [
      INDEX_SOURCE_VERSION,
      runtime.provider.trim(),
      runtime.model.trim(),
    ]
      .filter((part) => !part.isBlank)
      .join('::')
  }

  build(knowledge: KnowledgeRecord): KnowledgeChunk[] {
    const rawChunks = knowledge.sourceKind === 'code'
      ? this.buildCodeChunks(knowledge)
      : this.buildDocumentChunks(knowledge)

    return rawChunks
      .filter((chunk) => chunk.length >= MemoryConfig.MIN_CHUNK_LENGTH)
      .map((content, index) => ({ index, content }))
  }

  buildIndexSource(
    knowledge: KnowledgeRecord,
    chunks: KnowledgeChunk[] = this.build(knowledge),
  ): string {
    const serializedChunks = chunks
      .map((chunk) => `# chunk ${chunk.index}\n${chunk.content}`)
      .join('\n\n---\n\n')

    return [INDEX_SOURCE_VERSION, `knowledge:${knowledge.id}`, serializedChunks]
      .filter((part) => !part.isBlank)
      .join('\n\n')
  }

  private buildDocumentChunks(knowledge: KnowledgeRecord): string[] {
    const prefix = this.buildChunkPrefix(knowledge)
    const maxBodyLength = Math.max(
      MemoryConfig.MIN_CHUNK_LENGTH,
      MemoryConfig.CHUNK_SIZE - prefix.length - '\n内容:\n'.length,
    )
    const sections = this.splitSections(knowledge.content, maxBodyLength)

    return sections
      .map((section) => `${prefix}\n内容:\n${section}`.trim())
  }

  private buildCodeChunks(knowledge: KnowledgeRecord): string[] {
    const lines = knowledge.content.replace(/\r\n/g, '\n').split('\n')
    const symbols = this.workspaceCodeHelper
      .extractSymbols(knowledge.path, knowledge.content)
      .sort((left, right) => left.line - right.line || left.column - right.column)

    const sections = this.buildCodeSections(lines, symbols)
    const chunks: string[] = []

    for (const section of sections) {
      const prefix = this.buildChunkPrefix(knowledge, section.label)
      const maxBodyLength = Math.max(
        MemoryConfig.MIN_CHUNK_LENGTH,
        MemoryConfig.CHUNK_SIZE - prefix.length - '\n内容:\n'.length,
      )

      for (const slice of this.sliceLongText(section.content, maxBodyLength)) {
        chunks.push(`${prefix}\n内容:\n${slice}`.trim())
      }
    }

    return chunks
  }

  private buildChunkPrefix(knowledge: KnowledgeRecord, label?: string): string {
    return [
      `文档标题: ${knowledge.title.trim()}`,
      `文档路径: ${knowledge.path}`,
      `来源类型: ${knowledge.sourceKind}`,
      knowledge.summary.isBlank ? '' : `摘要: ${knowledge.summary.trim().truncate(180)}`,
      label ? `区块: ${label}` : '',
    ]
      .filter((line) => !line.isBlank)
      .join('\n')
  }

  private buildCodeSections(
    lines: string[],
    symbols: WorkspaceCodeSymbol[],
  ): CodeChunkSection[] {
    if (lines.isEmpty) {
      return []
    }

    const sections: CodeChunkSection[] = []
    const uniqueSymbols = symbols
      .filter((symbol, index, list) =>
        list.findIndex((entry) => entry.name === symbol.name && entry.line === symbol.line) === index,
      )
      .slice(0, CODE_CHUNK_MAX_SYMBOLS)

    const firstSymbolLine = uniqueSymbols.first?.line ?? null
    if (firstSymbolLine && firstSymbolLine > 1) {
      const headerContent = lines
        .slice(0, Math.min(firstSymbolLine - 1, 40))
        .join('\n')
        .trim()
      if (!headerContent.isBlank) {
        sections.push({
          label: '模块头部',
          content: headerContent,
        })
      }
    }

    if (uniqueSymbols.isEmpty) {
      return this.buildFallbackCodeSections(lines)
    }

    for (let index = 0; index < uniqueSymbols.length; index += 1) {
      const symbol = uniqueSymbols[index]
      const nextSymbol = uniqueSymbols[index + 1]
      const startLine = Math.max(0, symbol.line - 1)
      const endLine = Math.min(
        lines.length,
        nextSymbol ? nextSymbol.line - 1 : symbol.line - 1 + CODE_CHUNK_MAX_LINES,
      )
      const content = lines
        .slice(startLine, Math.max(startLine + 1, endLine))
        .join('\n')
        .trim()

      if (content.isBlank) {
        continue
      }

      sections.push({
        label: `符号 ${symbol.name} (${symbol.kind})`,
        content,
      })
    }

    return sections.length ? sections : this.buildFallbackCodeSections(lines)
  }

  private buildFallbackCodeSections(lines: string[]): CodeChunkSection[] {
    const sections: CodeChunkSection[] = []
    for (let start = 0; start < lines.length; start += CODE_CHUNK_MAX_LINES) {
      const end = Math.min(lines.length, start + CODE_CHUNK_MAX_LINES)
      const content = lines.slice(start, end).join('\n').trim()
      if (content.isBlank) {
        continue
      }

      sections.push({
        label: `代码片段 ${start + 1}-${end}`,
        content,
      })
    }

    return sections
  }

  private splitSections(content: string, maxBodyLength: number): string[] {
    const rawSections = this.extractRawSections(content)
    if (rawSections.isEmpty) {
      return this.sliceLongText(content, maxBodyLength)
    }

    const chunks: string[] = []
    for (const section of rawSections) {
      const normalized = section.trim()
      if (normalized.isBlank) continue

      if (normalized.length <= maxBodyLength) {
        chunks.push(normalized)
        continue
      }

      chunks.push(...this.sliceLongText(normalized, maxBodyLength))
    }

    return chunks
  }

  private extractRawSections(content: string): string[] {
    const sections: string[] = []
    const currentLines: string[] = []
    let inCodeFence = false

    const pushCurrent = (): void => {
      const normalized = currentLines.join('\n').trim()
      if (!normalized.isBlank) {
        sections.push(normalized)
      }
      currentLines.splice(0, currentLines.length)
    }

    const lines = content.replace(/\r\n/g, '\n').trim().split('\n')
    for (const rawLine of lines) {
      const line = rawLine.trimEnd()
      const trimmed = line.trim()

      if (!inCodeFence && trimmed.startsWith('#') && currentLines.length) {
        pushCurrent()
      }

      if (!inCodeFence && trimmed.isBlank) {
        pushCurrent()
        continue
      }

      currentLines.push(line)
      if (trimmed.startsWith('```')) {
        inCodeFence = !inCodeFence
      }
    }

    pushCurrent()
    return sections
  }

  private sliceLongText(value: string, maxLength: number): string[] {
    if (value.length <= maxLength) {
      return [value]
    }

    const chunks: string[] = []
    let start = 0

    while (start < value.length) {
      const targetEnd = Math.min(start + maxLength, value.length)
      let end = value.lastIndexOf('\n', targetEnd)
      if (end <= start + Math.floor(maxLength / 2)) {
        end = value.lastIndexOf(' ', targetEnd)
      }
      if (end <= start) {
        end = targetEnd
      }

      const slice = value.slice(start, end).trim()
      if (!slice.isBlank) {
        chunks.push(slice)
      }

      if (end >= value.length) {
        break
      }

      start = Math.max(start + 1, end - MemoryConfig.CHUNK_OVERLAP)
    }

    return chunks
  }
}

export { KnowledgeChunkBuilder }
