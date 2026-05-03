import { createHash } from 'crypto'
import { readdir, readFile, stat } from 'fs/promises'
import { basename, extname, join, relative, resolve } from 'path'
import { shouldSkipSystemSearchEntry } from '@shared/constants/workspaceVisibility'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { WorkspaceCodeSymbol } from '@shared/types'
import type {
  KnowledgeSourceKind,
  KnowledgeUpsertInput,
} from '../../domain/knowledge/KnowledgeTypes'
import { WorkspaceCodeHelper } from '../workspace/utils/WorkspaceCodeHelper'
import { WorkspaceSearchHelper } from '../workspace/utils/WorkspaceSearchHelper'

const MAX_DOCUMENT_BYTES = 256 * 1024
const MAX_CODE_FILE_BYTES = 96 * 1024
const MAX_SCAN_DEPTH = 6
const MAX_CODE_SCAN_FILES = 800
const DEFAULT_CODE_CANDIDATE_LIMIT = 12
const TEXT_EXTENSIONS = new Set(['.md', '.mdx', '.txt'])
const ALLOWED_CONFIG_NAMES = [
  /^package\.json$/i,
  /^tsconfig(?:\.[^.]+)?\.json$/i,
  /^bunfig\.toml$/i,
  /^vite\.config\.(?:[cm]?[jt]s)$/i,
  /^electron\.vite\.config\.(?:[cm]?[jt]s)$/i,
  /^tailwind\.config\.(?:[cm]?[jt]s)$/i,
  /^eslint\.config\.(?:[cm]?[jt]s)$/i,
  /^docker-compose(?:\.[^.]+)?\.ya?ml$/i,
  /^\.env\.example$/i,
] as const

interface CodeCandidateInput {
  workspaceRoot: string
  pathHints: string[]
  symbolHints: string[]
  limit?: number
}

interface PathSearchCandidate {
  candidate: KnowledgeWorkspaceCodeCandidate
  score: number
}

interface CodeSignalContext {
  directHintPaths: Set<string>
  importedTargetPaths: Set<string>
}

interface KnowledgeWorkspaceFileEntry {
  workspaceRoot: string
  absolutePath: string
  path: string
  sourceKind: KnowledgeSourceKind
  fileSize: number
  modifiedAt: number
}

interface KnowledgeWorkspacePreparedDocument {
  file: KnowledgeWorkspaceFileEntry
  document: KnowledgeUpsertInput
  contentHash: string
}

interface KnowledgeWorkspaceCodeCandidate extends KnowledgeWorkspacePreparedDocument {}

interface KnowledgeIndexedFileInspection {
  exists: boolean
  indexable: boolean
}

class KnowledgeWorkspaceStore {
  private readonly workspaceSearchHelper = new WorkspaceSearchHelper()
  private readonly workspaceCodeHelper = new WorkspaceCodeHelper()

  async listDocumentFiles(workspaceRoot: string): Promise<KnowledgeWorkspaceFileEntry[]> {
    const resolvedRoot = resolve(workspaceRoot)
    const files: KnowledgeWorkspaceFileEntry[] = []

    await this.collectDocumentFiles(resolvedRoot, resolvedRoot, 0, files)
    return files
  }

  async prepareDocument(
    file: KnowledgeWorkspaceFileEntry,
  ): Promise<KnowledgeWorkspacePreparedDocument | null> {
    const contentBuffer = await readFile(file.absolutePath).catch(() => null)
    if (!contentBuffer || !this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      return null
    }

    const content = contentBuffer.toString('utf-8').trim()
    if (content.isBlank) {
      return null
    }

    return {
      file,
      document: {
        workspaceRoot: file.workspaceRoot,
        path: file.path,
        title: this.buildDocumentTitle(file.path, content),
        summary: this.buildDocumentSummary(content, file.path),
        content,
        sourceKind: file.sourceKind,
        tags: this.buildDocumentTags(file.path, file.sourceKind),
      },
      contentHash: this.buildContentHash(content),
    }
  }

  async listCodeCandidates(input: CodeCandidateInput): Promise<KnowledgeWorkspaceCodeCandidate[]> {
    const workspaceRoot = resolve(input.workspaceRoot)
    const pathHints = input.pathHints
      .map((hint) => platformCompatibility.toPortablePathText(hint.trim()).replace(/^\.?\//, ''))
      .filter((hint) => !hint.isBlank)
      .unique()
    const symbolHints = input.symbolHints
      .map((hint) => hint.trim())
      .filter((hint) => !hint.isBlank)
      .unique()
    const signalContext = await this.buildCodeSignalContext(workspaceRoot, pathHints)
    const candidates: PathSearchCandidate[] = []
    const limit = input.limit ?? DEFAULT_CODE_CANDIDATE_LIMIT
    const scanState = { scannedFiles: 0 }

    await this.collectCodeCandidates({
      workspaceRoot,
      currentPath: workspaceRoot,
      depth: 0,
      pathHints,
      symbolHints,
      signalContext,
      limit,
      candidates,
      scanState,
    })

    return candidates
      .sort((left, right) =>
        right.score - left.score
        || left.candidate.document.path.length - right.candidate.document.path.length
        || left.candidate.document.path.localeCompare(right.candidate.document.path, 'en'))
      .slice(0, limit)
      .map((candidate) => candidate.candidate)
  }

  async inspectIndexedFile(
    workspaceRoot: string,
    relativePath: string,
    sourceKind: KnowledgeSourceKind,
  ): Promise<KnowledgeIndexedFileInspection> {
    const normalizedPath = platformCompatibility.toPortablePathText(relativePath).replace(/^\.?\//, '')
    if (normalizedPath.isBlank || !this.isWorkspacePathVisible(normalizedPath)) {
      return {
        exists: false,
        indexable: false,
      }
    }

    const absolutePath = resolve(workspaceRoot, normalizedPath)
    const normalizedResolvedPath = this.toRelativeWorkspacePath(workspaceRoot, absolutePath)
    if (!normalizedResolvedPath || normalizedResolvedPath !== normalizedPath) {
      return {
        exists: false,
        indexable: false,
      }
    }

    const fileStats = await stat(absolutePath).catch(() => null)
    if (!fileStats?.isFile()) {
      return {
        exists: false,
        indexable: false,
      }
    }

    const fileName = basename(normalizedPath)
    const indexable = sourceKind === 'code'
      ? this.shouldIncludeCodeFile(fileName)
      : this.shouldIncludeDocumentFile(fileName)

    return {
      exists: true,
      indexable,
    }
  }

  private async collectDocumentFiles(
    workspaceRoot: string,
    currentPath: string,
    depth: number,
    files: KnowledgeWorkspaceFileEntry[],
  ): Promise<void> {
    if (depth > MAX_SCAN_DEPTH) {
      return
    }

    const entries = await readdir(currentPath, { withFileTypes: true }).catch(() => null)
    if (!entries) {
      return
    }

    const sortedEntries = [...entries].sort((left, right) => left.name.localeCompare(right.name, 'en'))
    for (const entry of sortedEntries) {
      if (shouldSkipSystemSearchEntry(entry.name, entry.isDirectory(), false)) {
        continue
      }
      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(currentPath, entry.name)
      if (entry.isDirectory()) {
        await this.collectDocumentFiles(workspaceRoot, entryPath, depth + 1, files)
        continue
      }

      if (!entry.isFile() || !this.shouldIncludeDocumentFile(entry.name)) {
        continue
      }

      const fileStats = await stat(entryPath).catch(() => null)
      if (!fileStats?.isFile() || fileStats.size <= 0 || fileStats.size > MAX_DOCUMENT_BYTES) {
        continue
      }

      files.push({
        workspaceRoot,
        absolutePath: entryPath,
        path: platformCompatibility.toPortablePathText(relative(workspaceRoot, entryPath)),
        sourceKind: this.resolveSourceKind(entryPath),
        fileSize: fileStats.size,
        modifiedAt: Math.trunc(fileStats.mtimeMs),
      })
    }
  }

  private async collectCodeCandidates(args: {
    workspaceRoot: string
    currentPath: string
    depth: number
    pathHints: string[]
    symbolHints: string[]
    signalContext: CodeSignalContext
    limit: number
    candidates: PathSearchCandidate[]
    scanState: { scannedFiles: number }
  }): Promise<void> {
    if (args.depth > MAX_SCAN_DEPTH || args.scanState.scannedFiles >= MAX_CODE_SCAN_FILES) {
      return
    }

    const entries = await readdir(args.currentPath, { withFileTypes: true }).catch(() => null)
    if (!entries) {
      return
    }

    const sortedEntries = [...entries].sort((left, right) => left.name.localeCompare(right.name, 'en'))
    for (const entry of sortedEntries) {
      if (args.scanState.scannedFiles >= MAX_CODE_SCAN_FILES) {
        return
      }
      if (shouldSkipSystemSearchEntry(entry.name, entry.isDirectory(), false)) {
        continue
      }
      if (entry.isSymbolicLink()) {
        continue
      }

      const entryPath = join(args.currentPath, entry.name)
      if (entry.isDirectory()) {
        await this.collectCodeCandidates({
          ...args,
          currentPath: entryPath,
          depth: args.depth + 1,
        })
        continue
      }

      if (!entry.isFile() || !this.shouldIncludeCodeFile(entry.name)) {
        continue
      }

      args.scanState.scannedFiles += 1
      const candidate = await this.readCodeCandidate(
        args.workspaceRoot,
        entryPath,
        args.pathHints,
        args.symbolHints,
        args.signalContext,
      )
      if (!candidate) {
        continue
      }

      this.insertCandidate(args.candidates, candidate, args.limit)
    }
  }

  private shouldIncludeDocumentFile(name: string): boolean {
    const extension = extname(name).toLowerCase()
    if (TEXT_EXTENSIONS.has(extension)) {
      return true
    }

    return ALLOWED_CONFIG_NAMES.some((pattern) => pattern.test(name))
  }

  private shouldIncludeCodeFile(name: string): boolean {
    const extension = extname(name).toLowerCase()
    if (!this.workspaceCodeHelper.getCodeExtensions().includes(extension)) {
      return false
    }

    return !name.endsWith('.d.ts') && !name.endsWith('.min.js')
  }

  private async readCodeCandidate(
    workspaceRoot: string,
    absolutePath: string,
    pathHints: string[],
    symbolHints: string[],
    signalContext: CodeSignalContext,
  ): Promise<PathSearchCandidate | null> {
    const fileStats = await stat(absolutePath).catch(() => null)
    if (!fileStats?.isFile() || fileStats.size <= 0 || fileStats.size > MAX_CODE_FILE_BYTES) {
      return null
    }

    const relativePath = relative(workspaceRoot, absolutePath).replaceAll('\\', '/')
    const pathScore = this.scorePathHints(relativePath, absolutePath, pathHints)
    const relationScore = this.scoreRelationHints(relativePath, signalContext)
    const needsSymbolInspection = symbolHints.length > 0 || pathScore > 0 || relationScore > 0
    if (!needsSymbolInspection) {
      return null
    }

    const contentBuffer = await readFile(absolutePath).catch(() => null)
    if (!contentBuffer || !this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      return null
    }

    const content = contentBuffer.toString('utf-8').trim()
    if (content.isBlank) {
      return null
    }

    const symbols = this.workspaceCodeHelper.extractSymbols(relativePath, content)
    const symbolScore = this.scoreSymbolHints(content, symbols, symbolHints)
    const importScore = this.scoreImportRelation(absolutePath, content, workspaceRoot, signalContext)
    if (pathScore <= 0 && symbolScore <= 0 && relationScore <= 0 && importScore <= 0) {
      return null
    }

    return {
      candidate: {
        file: {
          workspaceRoot,
          absolutePath,
          path: relativePath,
          sourceKind: 'code',
          fileSize: fileStats.size,
          modifiedAt: Math.trunc(fileStats.mtimeMs),
        },
        document: {
          workspaceRoot,
          path: relativePath,
          title: basename(relativePath),
          summary: this.buildCodeSummary(relativePath, symbols, content),
          content,
          sourceKind: 'code',
          tags: this.buildCodeTags(relativePath, symbols),
        },
        contentHash: this.buildContentHash(content),
      },
      score: pathScore + relationScore + importScore + symbolScore,
    }
  }

  private async buildCodeSignalContext(
    workspaceRoot: string,
    pathHints: string[],
  ): Promise<CodeSignalContext> {
    const directHintPaths = new Set<string>()
    const importedTargetPaths = new Set<string>()

    for (const pathHint of pathHints.slice(0, 10)) {
      const absoluteHintPath = this.resolveHintPath(workspaceRoot, pathHint)
      if (!absoluteHintPath) {
        continue
      }

      const relativeHintPath = this.toRelativeWorkspacePath(workspaceRoot, absoluteHintPath)
      if (!relativeHintPath) {
        continue
      }
      directHintPaths.add(relativeHintPath)

      if (!this.shouldIncludeCodeFile(basename(relativeHintPath))) {
        continue
      }

      const fileStats = await stat(absoluteHintPath).catch(() => null)
      if (!fileStats?.isFile() || fileStats.size <= 0 || fileStats.size > MAX_CODE_FILE_BYTES) {
        continue
      }

      const contentBuffer = await readFile(absoluteHintPath).catch(() => null)
      if (!contentBuffer || !this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
        continue
      }

      const content = contentBuffer.toString('utf-8').trim()
      if (content.isBlank) {
        continue
      }

      for (const importRecord of this.workspaceCodeHelper.extractImports(absoluteHintPath, content)) {
        if (!importRecord.isRelative) {
          continue
        }

        for (const candidatePath of this.workspaceCodeHelper.createImportTargetCandidates(
          absoluteHintPath,
          importRecord.specifier,
        )) {
          const relativeCandidatePath = this.toRelativeWorkspacePath(workspaceRoot, candidatePath)
          if (relativeCandidatePath) {
            importedTargetPaths.add(relativeCandidatePath)
          }
        }
      }
    }

    return {
      directHintPaths,
      importedTargetPaths,
    }
  }

  private resolveSourceKind(path: string): KnowledgeSourceKind {
    const extension = extname(path).toLowerCase()
    if (extension === '.json') {
      return 'json'
    }
    if (TEXT_EXTENSIONS.has(extension)) {
      return extension === '.md' || extension === '.mdx' ? 'markdown' : 'text'
    }
    return 'config'
  }

  private buildDocumentTitle(path: string, content: string): string {
    const heading = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => /^#{1,6}\s+\S+/.test(line))

    if (heading) {
      return heading.replace(/^#{1,6}\s+/, '').trim().truncate(120)
    }

    return basename(path).truncate(120)
  }

  private buildDocumentSummary(content: string, path: string): string {
    const lines = content
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => !line.isBlank)
      .filter((line) => !/^#{1,6}\s+/.test(line))
      .filter((line) => !/^```/.test(line))

    const summary = lines
      .find((line) => line.length >= 24)
      ?? lines.first
      ?? path

    return summary.truncate(220)
  }

  private buildDocumentTags(path: string, sourceKind: KnowledgeSourceKind): string[] {
    const segments = path.split('/').filter(Boolean)
    const filename = segments.last ?? path
    const extension = extname(filename).replace(/^\./, '').toLowerCase()

    return [
      'workspace-knowledge',
      sourceKind,
      extension || null,
      segments.first ?? null,
      filename.replace(extname(filename), '').toLowerCase(),
    ]
      .compact()
      .unique()
  }

  private buildCodeSummary(
    relativePath: string,
    symbols: WorkspaceCodeSymbol[],
    content: string,
  ): string {
    const exportedSymbols = symbols.filter((symbol) => symbol.exported)
    const preferredSymbols = (exportedSymbols.length ? exportedSymbols : symbols)
      .slice(0, 6)
      .map((symbol) => `${symbol.name}:${symbol.kind}`)

    if (preferredSymbols.length) {
      return `代码符号：${preferredSymbols.join(', ')}`.truncate(220)
    }

    const firstMeaningfulLine = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => !line.isBlank && !line.startsWith('//'))

    return (firstMeaningfulLine ?? relativePath).truncate(220)
  }

  private buildCodeTags(relativePath: string, symbols: WorkspaceCodeSymbol[]): string[] {
    const segments = relativePath.split('/').filter(Boolean)
    const filename = segments.last ?? relativePath
    const extension = extname(filename).replace(/^\./, '').toLowerCase()
    const symbolTags = symbols
      .slice(0, 12)
      .flatMap((symbol) => [
        symbol.name,
        `${symbol.kind}:${symbol.name}`,
        symbol.exported ? `export:${symbol.name}` : null,
      ])

    return [
      'workspace-knowledge',
      'code',
      extension || null,
      segments.first ?? null,
      filename.replace(extname(filename), '').toLowerCase(),
      ...symbolTags,
    ]
      .compact()
      .unique()
  }

  private scorePathHints(relativePath: string, absolutePath: string, pathHints: string[]): number {
    if (pathHints.isEmpty) {
      return 0
    }

    let bestScore = 0
    for (const hint of pathHints) {
      const normalizedHint = platformCompatibility.toPortablePathText(hint.trim()).replace(/^\.?\//, '')
      if (relativePath === normalizedHint) {
        bestScore = Math.max(bestScore, 1)
        continue
      }

      const score = this.workspaceSearchHelper.scorePathMatch(
        relativePath,
        absolutePath,
        hint,
        'fuzzy',
      )
      if (typeof score === 'number') {
        bestScore = Math.max(bestScore, score / 120)
      }
    }

    return bestScore.clamp(0, 1)
  }

  private scoreRelationHints(relativePath: string, signalContext: CodeSignalContext): number {
    let score = 0
    if (signalContext.directHintPaths.has(relativePath)) {
      score += 0.3
    }
    if (signalContext.importedTargetPaths.has(relativePath)) {
      score += 0.22
    }
    return score.clamp(0, 0.6)
  }

  private scoreSymbolHints(
    content: string,
    symbols: WorkspaceCodeSymbol[],
    symbolHints: string[],
  ): number {
    if (symbolHints.isEmpty) {
      return 0
    }

    const normalizedContent = content.toLowerCase()
    let score = 0
    for (const hint of symbolHints) {
      const normalizedHint = hint.trim().toLowerCase()
      if (normalizedHint.isBlank) {
        continue
      }

      if (symbols.some((symbol) => symbol.name.toLowerCase() === normalizedHint)) {
        score += 0.38
        continue
      }
      if (symbols.some((symbol) => symbol.name.toLowerCase().includes(normalizedHint))) {
        score += 0.2
        continue
      }
      if (normalizedContent.includes(normalizedHint)) {
        score += 0.12
      }
    }

    return score.clamp(0, 0.9)
  }

  private scoreImportRelation(
    absolutePath: string,
    content: string,
    workspaceRoot: string,
    signalContext: CodeSignalContext,
  ): number {
    let score = 0
    for (const importRecord of this.workspaceCodeHelper.extractImports(absolutePath, content)) {
      if (!importRecord.isRelative) {
        continue
      }

      for (const candidatePath of this.workspaceCodeHelper.createImportTargetCandidates(
        absolutePath,
        importRecord.specifier,
      )) {
        const relativeCandidatePath = this.toRelativeWorkspacePath(workspaceRoot, candidatePath)
        if (relativeCandidatePath && signalContext.directHintPaths.has(relativeCandidatePath)) {
          score += 0.18
          break
        }
      }
    }

    return score.clamp(0, 0.45)
  }

  private insertCandidate(
    candidates: PathSearchCandidate[],
    candidate: PathSearchCandidate,
    limit: number,
  ): void {
    const existingIndex = candidates.findIndex(
      (entry) => entry.candidate.document.path === candidate.candidate.document.path,
    )
    if (existingIndex >= 0) {
      if (candidates[existingIndex]!.score >= candidate.score) {
        return
      }
      candidates.splice(existingIndex, 1)
    }

    candidates.push(candidate)
    candidates.sort((left, right) => right.score - left.score)
    if (candidates.length > limit * 2) {
      candidates.length = limit * 2
    }
  }

  private resolveHintPath(workspaceRoot: string, pathHint: string): string | null {
    const normalizedHint = platformCompatibility.toPortablePathText(pathHint.trim())
    if (normalizedHint.isBlank) {
      return null
    }

    const absolutePath = resolve(workspaceRoot, normalizedHint)
    const relativePath = this.toRelativeWorkspacePath(workspaceRoot, absolutePath)
    return relativePath ? absolutePath : null
  }

  private toRelativeWorkspacePath(workspaceRoot: string, absolutePath: string): string | null {
    const relativePath = getRelativePathInsideRoot(workspaceRoot, absolutePath)
    if (!relativePath || relativePath === '.') {
      return null
    }
    return toPortableRelativePath(relativePath)
  }

  private isWorkspacePathVisible(relativePath: string): boolean {
    const segments = relativePath.split('/').filter(Boolean)
    if (segments.isEmpty) {
      return false
    }

    return segments.every((segment, index) =>
      !shouldSkipSystemSearchEntry(segment, index < segments.length - 1, false))
  }

  private buildContentHash(content: string): string {
    return createHash('sha1').update(content.trim()).digest('hex')
  }
}

export type {
  KnowledgeIndexedFileInspection,
  KnowledgeWorkspaceCodeCandidate,
  KnowledgeWorkspaceFileEntry,
  KnowledgeWorkspacePreparedDocument,
}
export { KnowledgeWorkspaceStore }
