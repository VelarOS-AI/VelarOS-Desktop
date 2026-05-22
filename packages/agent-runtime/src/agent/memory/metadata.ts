import { basename } from 'node:path'

import type { MemoryRecord } from '@velaros/core/types'

import { MemoryText } from './text'

interface CodingRecallProfile {
  focusPaths: string[]
  verificationCommands: string[]
  preferredToolFlow: string[]
  symbolHints: string[]
  recentEntries: string[]
  outcomeHighlights: string[]
}

class MemoryMetadata {
  constructor(
    private readonly textHelper = new MemoryText(),
    private readonly maxRecentEntries = 8
  ) {}

  public mergeRecentEntries(existingMemory: Nullable<MemoryRecord>, latestEntry: string): string[] {
    const previous = this.readRecentEntries(existingMemory)
    return [latestEntry, ...previous.filter((entry) => entry !== latestEntry)].slice(
      0,
      this.maxRecentEntries
    )
  }

  public mergeStringValues(existing: string[], next: string[], limit: number): string[] {
    return [...next, ...existing.filter((value) => !next.includes(value))]
      .filter((value, index, values) => value && values.indexOf(value) === index)
      .slice(0, limit)
  }

  public readStringArrayMetadata(memory: Nullable<MemoryRecord>, key: string): string[] {
    if (!memory?.metadata || !isObject(memory.metadata)) {
      return []
    }

    const value = (memory.metadata as Record<string, unknown>)[key]
    if (!isArray(value)) {
      return []
    }

    return value.filter((entry): entry is string => isString(entry))
  }

  public extractVerificationCommands(verificationNotes: string[]): string[] {
    return verificationNotes
      .map((note) => {
        const separatorIndex = note.indexOf(' ')
        return separatorIndex >= 0 ? note.slice(separatorIndex + 1).trim() : ''
      })
      .filter((command, index, commands) => command && commands.indexOf(command) === index)
  }

  public rankSessionMemories<TMemory extends MemoryRecord>(
    memories: TMemory[],
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[] = [],
    symbolHints: string[] = []
  ): TMemory[] {
    const normalizedTaskHints = taskPathHints.map((path) =>
      this.textHelper.normalizeComparablePath(path)
    )
    const normalizedCurrentPaths = currentPaths.map((path) =>
      this.textHelper.normalizeComparablePath(path)
    )
    const normalizedStructuralPaths = structuralPaths.map((path) =>
      this.textHelper.normalizeComparablePath(path)
    )

    return [...memories].sort((left, right) => {
      const rightScore = this.scoreSessionMemory(
        right,
        normalizedTaskHints,
        normalizedCurrentPaths,
        normalizedStructuralPaths,
        symbolHints
      )
      const leftScore = this.scoreSessionMemory(
        left,
        normalizedTaskHints,
        normalizedCurrentPaths,
        normalizedStructuralPaths,
        symbolHints
      )
      if (rightScore !== leftScore) {
        return rightScore - leftScore
      }

      return right.updatedAt - left.updatedAt
    })
  }

  public buildRecallProfile(
    memory: Nullable<MemoryRecord>,
    recentSessions: MemoryRecord[]
  ): CodingRecallProfile {
    const sessionFocusPaths = recentSessions.flatMap((session) =>
      this.readStringArrayMetadata(session, 'changedPaths').slice(0, 3)
    )
    const sessionVerificationCommands = recentSessions.flatMap((session) =>
      this.extractVerificationCommands(this.readStringArrayMetadata(session, 'verificationNotes'))
    )
    const sessionOutcomeHighlights = recentSessions
      .map((session) => session.summary)
      .filter((summary, index, summaries) => summary && summaries.indexOf(summary) === index)

    return {
      focusPaths: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'focusPaths'),
        sessionFocusPaths,
        6
      ),
      verificationCommands: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'verificationCommands'),
        sessionVerificationCommands,
        5
      ),
      preferredToolFlow: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'preferredToolFlow'),
        recentSessions.flatMap((session) =>
          this.readStringArrayMetadata(session, 'suggestedToolFlow')
        ),
        6
      ),
      symbolHints: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'symbolHints'),
        recentSessions.flatMap((session) => this.readStringArrayMetadata(session, 'symbolHints')),
        6
      ),
      recentEntries: this.readRecentEntries(memory).slice(0, 3),
      outcomeHighlights: this.mergeStringValues(
        this.readStringArrayMetadata(memory, 'outcomeHighlights'),
        sessionOutcomeHighlights,
        3
      ),
    }
  }

  public buildProfileLines(profile: CodingRecallProfile): string[] {
    const lines: string[] = []

    if (!profile.focusPaths.isEmpty) {
      lines.push(`- 关注路径：${profile.focusPaths.join(', ')}`)
    }

    if (!profile.verificationCommands.isEmpty) {
      lines.push(`- 验证偏好：${profile.verificationCommands.join(' | ')}`)
    }

    if (!profile.preferredToolFlow.isEmpty) {
      lines.push(`- 偏好工具流：${profile.preferredToolFlow.join(' -> ')}`)
    }

    if (!profile.symbolHints.isEmpty) {
      lines.push(`- 记住的符号：${profile.symbolHints.join(', ')}`)
    }

    lines.push(...profile.recentEntries.map((entry) => `- 已验证路径：${entry}`))
    lines.push(...profile.outcomeHighlights.map((entry) => `- 结果提示：${entry}`))
    return lines
  }

  private scoreSessionMemory(
    memory: MemoryRecord,
    taskPathHints: string[],
    currentPaths: string[],
    structuralPaths: string[],
    symbolHints: string[]
  ): number {
    const memoryPaths = this.readMemoryPaths(memory)
    const taskOverlap = this.countPathOverlap(memoryPaths, taskPathHints)
    const currentOverlap = this.countPathOverlap(memoryPaths, currentPaths)
    const structuralOverlap = this.countPathOverlap(memoryPaths, structuralPaths)
    const symbolMentions = this.countSymbolMentions(memory, symbolHints)
    return currentOverlap * 4 + structuralOverlap * 3.5 + taskOverlap * 3 + symbolMentions * 2
  }

  private countPathOverlap(memoryPaths: string[], targetPaths: string[]): number {
    if (memoryPaths.isEmpty || targetPaths.isEmpty) {
      return 0
    }

    let score = 0
    for (const memoryPath of memoryPaths) {
      for (const targetPath of targetPaths) {
        if (memoryPath === targetPath) {
          score += 2
          continue
        }

        if (memoryPath.endsWith(`/${targetPath}`) || targetPath.endsWith(`/${memoryPath}`)) {
          score += 1.5
          continue
        }

        if (basename(memoryPath) === basename(targetPath)) {
          score += 1
        }
      }
    }

    return score
  }

  private readMemoryPaths(memory: MemoryRecord): string[] {
    return this.mergeStringValues(
      this.readStringArrayMetadata(memory, 'focusPaths'),
      this.readStringArrayMetadata(memory, 'changedPaths')
        .concat(this.readStringArrayMetadata(memory, 'structuralPaths'))
        .concat(this.readStringArrayMetadata(memory, 'lastChangedPaths')),
      16
    ).map((path) => this.textHelper.normalizeComparablePath(path))
  }

  private countSymbolMentions(memory: MemoryRecord, symbolHints: string[]): number {
    if (symbolHints.isEmpty) {
      return 0
    }

    const haystack = `${memory.title}\n${memory.summary}\n${memory.content}`.toLowerCase()
    let score = 0

    for (const symbol of symbolHints) {
      const normalized = symbol.toLowerCase()
      if (haystack.includes(normalized)) {
        score += 1
      }
    }

    return score
  }

  private readRecentEntries(memory: Nullable<MemoryRecord>): string[] {
    return this.readStringArrayMetadata(memory, 'recentSessions')
  }
}

export type { CodingRecallProfile }
export { MemoryMetadata }
export { MemoryMetadata as AgentMemoryMetadataHelper }
