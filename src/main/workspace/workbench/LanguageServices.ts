import { type Dirent,existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'

import * as ts from 'typescript'
import {
  getCSSLanguageService,
  getLESSLanguageService,
  getSCSSLanguageService,
  type LanguageService as CssLanguageService,
} from 'vscode-css-languageservice'
import { getLanguageService as getHtmlLanguageService } from 'vscode-html-languageservice'
import { TextDocument } from 'vscode-languageserver-textdocument'
import { URI } from 'vscode-uri'

import type {
  WorkbenchLanguageServiceCapability,
  WorkbenchLanguageServiceCompletionResult,
  WorkbenchLanguageServiceDefinitionResult,
  WorkbenchLanguageServiceDescriptorSnapshot,
  WorkbenchLanguageServiceDiagnostic,
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceFileEdit,
  WorkbenchLanguageServiceLocation,
  WorkbenchLanguageServicePosition,
  WorkbenchLanguageServicePositionRequest,
  WorkbenchLanguageServiceRange,
  WorkbenchLanguageServiceRenameRequest,
  WorkbenchLanguageServiceRenameResult,
  WorkbenchLanguageServiceRequest,
  WorkbenchLanguageServiceResolveResult,
} from '@shared/types'
import {
  getWorkbenchPathExtension,
  normalizeWorkbenchLanguage,
  resolveBuiltinWorkbenchLanguageService,
  resolvePluginWorkbenchLanguageService,
  type WorkbenchLanguageServiceDescriptor,
} from '@shared/workbenchLanguageServices'

import { extractIdentifierAtPosition } from '../../codeIntelligence/codegraph/symbolExtraction'
import { codeIntelligenceService } from '../../codeIntelligence/Runtime'

import type { PathResolver } from './PathResolver'

const TypeScriptExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.cts', '.mts', '.cjs', '.mjs'])
const MaxTypeScriptProjectFiles = 800
const SkippedDirectoryNames = new Set([
  '.data',
  '.git',
  '.idea',
  '.velaros',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
])

interface TypeScriptProjectSnapshot {
  projectRoot: string
  requestPath: string
  requestAbsolutePath: string
  files: Map<string, string>
  service: ts.LanguageService
}

class WorkbenchLanguageServices {
  private readonly log = Log.tag('WorkbenchLanguageServices')

  constructor(private readonly pathResolver: PathResolver) {}

  public async resolveLanguageService(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceResolveResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const token = this.resolveToken(request)
    const builtin = resolveBuiltinWorkbenchLanguageService(token)
    const plugin = builtin ? null : resolvePluginWorkbenchLanguageService(token)
    const service = builtin ?? plugin

    return {
      projectRoot,
      path: request.path,
      languageId: token || 'text',
      status: builtin ? 'ready' : plugin ? 'plugin-required' : 'unsupported',
      service: service ? this.toServiceSnapshot(service) : null,
      capabilities: builtin ? this.capabilitiesForBuiltinService(builtin) : [],
    }
  }

  public async getDefinition(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceDefinitionResult> {
    const resolved = await this.resolveLanguageService(request)
    if (resolved.service?.runtime !== 'typescript-language-service') {
      const fallback = await this.getCodeGraphDefinitionFallback(resolved.projectRoot, request)
      return {
        projectRoot: resolved.projectRoot,
        path: request.path,
        locations: fallback,
      }
    }

    const snapshot = await this.createTypeScriptProjectSnapshot(request)
    const offset = this.offsetFromPosition(
      snapshot.files.get(snapshot.requestAbsolutePath) ?? '',
      request.position
    )
    const definitions =
      snapshot.service.getDefinitionAtPosition(snapshot.requestAbsolutePath, offset) ?? []

    const locations = definitions
      .map((definition) =>
        this.locationFromTextSpan(snapshot, definition.fileName, definition.textSpan)
      )
      .filter((location): location is WorkbenchLanguageServiceLocation => isPresent(location))

    if (locations.length > 0) {
      return {
        projectRoot: snapshot.projectRoot,
        path: snapshot.requestPath,
        locations,
      }
    }

    const fallback = await this.getCodeGraphDefinitionFallback(resolved.projectRoot, request)
    return {
      projectRoot: snapshot.projectRoot,
      path: snapshot.requestPath,
      locations: fallback,
    }
  }

  public async getCompletions(
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceCompletionResult> {
    const resolved = await this.resolveLanguageService(request)
    if (resolved.service?.runtime !== 'typescript-language-service') {
      return {
        projectRoot: resolved.projectRoot,
        path: request.path,
        items: this.getBuiltinLanguageServiceCompletions(
          request,
          resolved.projectRoot,
          (toNullable(resolved.service?.runtime))
        ),
      }
    }

    const snapshot = await this.createTypeScriptProjectSnapshot(request)
    const offset = this.offsetFromPosition(
      snapshot.files.get(snapshot.requestAbsolutePath) ?? '',
      request.position
    )
    const completions = snapshot.service.getCompletionsAtPosition(
      snapshot.requestAbsolutePath,
      offset,
      {
        includeCompletionsForModuleExports: true,
        includeCompletionsWithInsertText: true,
        includeAutomaticOptionalChainCompletions: true,
      }
    )

    return {
      projectRoot: snapshot.projectRoot,
      path: snapshot.requestPath,
      items:
        completions?.entries.slice(0, 120).map((entry) => ({
          label: entry.name,
          kind: entry.kind,
          detail: entry.sourceDisplay?.map((part) => part.text).join('') ?? entry.source,
          insertText: entry.insertText,
        })) ?? [],
    }
  }

  public async getDiagnostics(
    request: WorkbenchLanguageServiceRequest
  ): Promise<WorkbenchLanguageServiceDiagnosticsResult> {
    const resolved = await this.resolveLanguageService(request)
    if (resolved.service?.runtime !== 'typescript-language-service') {
      return {
        projectRoot: resolved.projectRoot,
        path: request.path,
        diagnostics: this.getBuiltinLanguageServiceDiagnostics(
          request,
          resolved.projectRoot,
          (toNullable(resolved.service?.runtime))
        ),
      }
    }

    const snapshot = await this.createTypeScriptProjectSnapshot(request)
    const diagnostics = [
      ...snapshot.service.getSyntacticDiagnostics(snapshot.requestAbsolutePath),
      ...snapshot.service.getSemanticDiagnostics(snapshot.requestAbsolutePath),
      ...snapshot.service.getSuggestionDiagnostics(snapshot.requestAbsolutePath),
    ]

    return {
      projectRoot: snapshot.projectRoot,
      path: snapshot.requestPath,
      diagnostics: diagnostics
        .map((diagnostic) => this.diagnosticFromTypeScript(snapshot, diagnostic))
        .filter(
          (diagnostic): diagnostic is WorkbenchLanguageServiceDiagnostic => isPresent(diagnostic)
        ),
    }
  }

  public async getRename(
    request: WorkbenchLanguageServiceRenameRequest
  ): Promise<WorkbenchLanguageServiceRenameResult> {
    const resolved = await this.resolveLanguageService(request)
    if (resolved.service?.runtime !== 'typescript-language-service') {
      return { projectRoot: resolved.projectRoot, path: request.path, changes: [] }
    }

    const snapshot = await this.createTypeScriptProjectSnapshot(request)
    const offset = this.offsetFromPosition(
      snapshot.files.get(snapshot.requestAbsolutePath) ?? '',
      request.position
    )
    const renameLocations =
      snapshot.service.findRenameLocations(snapshot.requestAbsolutePath, offset, false, false, {
        providePrefixAndSuffixTextForRename: false,
      }) ?? []
    const editsByPath = new Map<string, WorkbenchLanguageServiceFileEdit>()

    for (const location of renameLocations) {
      const range = this.rangeFromTextSpan(snapshot, location.fileName, location.textSpan)
      const relativePath = this.relativePathFor(snapshot.projectRoot, location.fileName)
      if (!range || !relativePath) {
        continue
      }

      const fileEdit =
        editsByPath.get(relativePath) ??
        ({
          path: relativePath,
          edits: [],
        } satisfies WorkbenchLanguageServiceFileEdit)
      fileEdit.edits.push({ range, newText: request.newName })
      editsByPath.set(relativePath, fileEdit)
    }

    return {
      projectRoot: snapshot.projectRoot,
      path: snapshot.requestPath,
      changes: [...editsByPath.values()],
    }
  }

  private resolveToken(request: WorkbenchLanguageServiceRequest): string {
    return (
      getWorkbenchPathExtension(request.path) || normalizeWorkbenchLanguage(request.language ?? '')
    )
  }

  private toServiceSnapshot(
    service: WorkbenchLanguageServiceDescriptor
  ): WorkbenchLanguageServiceDescriptorSnapshot {
    return {
      id: service.id,
      label: service.label,
      installKind: service.installKind,
      runtime: service.runtime,
      packageName: toOptional(service.packageName),
      command: toOptional(service.command),
      args: toOptional(service.args),
    }
  }

  private capabilitiesForBuiltinService(
    service: WorkbenchLanguageServiceDescriptor
  ): WorkbenchLanguageServiceCapability[] {
    if (service.runtime === 'typescript-language-service') {
      return ['completion', 'definition', 'diagnostics', 'rename']
    }

    return ['completion', 'diagnostics']
  }

  private getBuiltinLanguageServiceCompletions(
    request: WorkbenchLanguageServicePositionRequest,
    projectRoot: string,
    runtime: Nullable<WorkbenchLanguageServiceDescriptor['runtime']>
  ): WorkbenchLanguageServiceCompletionResult['items'] {
    if (runtime === 'html-language-service') {
      const document = this.createLanguageServiceDocument(request, projectRoot, 'html')
      const service = getHtmlLanguageService()
      const completions = service.doComplete(
        document,
        this.languageServicePosition(request.position),
        service.parseHTMLDocument(document)
      )
      return completions.items.slice(0, 120).map((item) => ({
        label: item.label,
        kind: mapDefined(item.kind, String),
        detail: item.detail,
        insertText: item.textEdit ? item.textEdit.newText : item.insertText,
      }))
    }

    if (runtime === 'css-language-service') {
      const languageId = this.cssLanguageIdForPath(request.path)
      const document = this.createLanguageServiceDocument(request, projectRoot, languageId)
      const service = this.cssLanguageServiceForLanguageId(languageId)
      const completions = service.doComplete(
        document,
        this.languageServicePosition(request.position),
        service.parseStylesheet(document)
      )
      return completions.items.slice(0, 120).map((item) => ({
        label: item.label,
        kind: mapDefined(item.kind, String),
        detail: item.detail,
        insertText: item.textEdit ? item.textEdit.newText : item.insertText,
      }))
    }

    return []
  }

  private getBuiltinLanguageServiceDiagnostics(
    request: WorkbenchLanguageServiceRequest,
    projectRoot: string,
    runtime: Nullable<WorkbenchLanguageServiceDescriptor['runtime']>
  ): WorkbenchLanguageServiceDiagnostic[] {
    if (runtime === 'html-language-service') {
      return []
    }

    if (runtime === 'css-language-service') {
      const languageId = this.cssLanguageIdForPath(request.path)
      const document = this.createLanguageServiceDocument(request, projectRoot, languageId)
      const service = this.cssLanguageServiceForLanguageId(languageId)
      return service
        .doValidation(document, service.parseStylesheet(document))
        .map((diagnostic) => ({
          path: request.path,
          severity: diagnostic.severity === 1 ? 'error' : 'warning',
          message: diagnostic.message,
          source: languageId,
          range: this.rangeFromLanguageServiceRange(diagnostic.range),
        }))
    }

    return []
  }

  private createLanguageServiceDocument(
    request: WorkbenchLanguageServiceRequest,
    projectRoot: string,
    languageId: string
  ): TextDocument {
    const absolutePath = this.resolveAbsoluteProjectPath(projectRoot, request.path)
    return TextDocument.create(
      URI.file(absolutePath).toString(),
      languageId,
      0,
      request.content ?? this.safeReadFile(absolutePath) ?? ''
    )
  }

  private languageServicePosition(position: WorkbenchLanguageServicePosition): {
    line: number
    character: number
  } {
    return {
      line: Math.max(0, position.line - 1),
      character: Math.max(0, position.column - 1),
    }
  }

  private rangeFromLanguageServiceRange(range: {
    start: { line: number; character: number }
    end: { line: number; character: number }
  }): WorkbenchLanguageServiceRange {
    return {
      startLine: range.start.line + 1,
      startColumn: range.start.character + 1,
      endLine: range.end.line + 1,
      endColumn: range.end.character + 1,
    }
  }

  private cssLanguageIdForPath(path: string): 'css' | 'less' | 'scss' {
    const extension = getWorkbenchPathExtension(path)
    if (extension === 'less') {
      return 'less'
    }
    if (extension === 'scss' || extension === 'sass') {
      return 'scss'
    }
    return 'css'
  }

  private cssLanguageServiceForLanguageId(languageId: 'css' | 'less' | 'scss'): CssLanguageService {
    switch (languageId) {
      case 'less': {
        return getLESSLanguageService()
      }
      case 'scss': {
        return getSCSSLanguageService()
      }
      default: {
        return getCSSLanguageService()
      }
    }
  }

  private async createTypeScriptProjectSnapshot(
    request: WorkbenchLanguageServiceRequest
  ): Promise<TypeScriptProjectSnapshot> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const requestAbsolutePath = this.resolveAbsoluteProjectPath(projectRoot, request.path)
    const files = this.collectTypeScriptFiles(projectRoot)
    const requestContent = request.content ?? this.safeReadFile(requestAbsolutePath) ?? ''

    files.set(requestAbsolutePath, requestContent)
    for (const openFile of request.openFiles ?? []) {
      const absolutePath = this.resolveAbsoluteProjectPath(projectRoot, openFile.path)
      if (TypeScriptExtensions.has(this.extensionWithDot(absolutePath))) {
        files.set(absolutePath, openFile.content)
      }
    }

    const service = ts.createLanguageService(
      this.createTypeScriptLanguageServiceHost(projectRoot, files)
    )

    return {
      projectRoot,
      requestPath: this.pathResolver.toProjectRelativePath(projectRoot, requestAbsolutePath),
      requestAbsolutePath,
      files,
      service,
    }
  }

  private createTypeScriptLanguageServiceHost(
    projectRoot: string,
    files: Map<string, string>
  ): ts.LanguageServiceHost {
    const compilerOptions: ts.CompilerOptions = {
      allowJs: true,
      allowSyntheticDefaultImports: true,
      checkJs: false,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
    }

    return {
      getCompilationSettings: () => compilerOptions,
      getScriptFileNames: () => [...files.keys()],
      getScriptVersion: () => '0',
      getScriptSnapshot: (fileName) => {
        const content = files.get(fileName) ?? this.safeReadFile(fileName)
        return optionalWhenLazy(isPresent(content), () => ts.ScriptSnapshot.fromString(content!))
      },
      getCurrentDirectory: () => projectRoot,
      getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
      fileExists: (fileName) => files.has(fileName) || ts.sys.fileExists(fileName),
      readFile: (fileName) => files.get(fileName) ?? ts.sys.readFile(fileName),
      readDirectory: ts.sys.readDirectory,
      directoryExists: ts.sys.directoryExists,
      getDirectories: ts.sys.getDirectories,
      useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
      getNewLine: () => ts.sys.newLine,
    }
  }

  private collectTypeScriptFiles(projectRoot: string): Map<string, string> {
    const files = new Map<string, string>()
    const visit = (directory: string): void => {
      if (files.size >= MaxTypeScriptProjectFiles) {
        return
      }

      let entries: Dirent[]
      try {
        entries = readdirSync(directory, { withFileTypes: true })
      } catch (error) {
        this.log.debug('读取 TypeScript 项目目录失败', { directory, error })
        return
      }

      for (const entry of entries) {
        if (files.size >= MaxTypeScriptProjectFiles) {
          return
        }

        if (entry.isDirectory()) {
          if (!SkippedDirectoryNames.has(entry.name)) {
            visit(resolve(directory, entry.name))
          }
          continue
        }

        if (!entry.isFile()) {
          continue
        }

        const absolutePath = resolve(directory, entry.name)
        if (!TypeScriptExtensions.has(this.extensionWithDot(absolutePath))) {
          continue
        }

        const content = this.safeReadFile(absolutePath)
        if (isPresent(content)) {
          files.set(absolutePath, content)
        }
      }
    }

    visit(projectRoot)
    return files
  }

  private resolveAbsoluteProjectPath(projectRoot: string, path: string): string {
    const absolutePath = resolve(projectRoot, path)
    this.pathResolver.assertAllowedProjectPath(projectRoot, absolutePath, path)
    return absolutePath
  }

  private extensionWithDot(path: string): string {
    const index = path.lastIndexOf('.')
    return index === -1 ? '' : path.slice(index).toLowerCase()
  }

  private safeReadFile(path: string): Nullable<string> {
    try {
      if (!existsSync(path) || !statSync(path).isFile()) {
        return null
      }
      return readFileSync(path, 'utf8')
    } catch (error) {
      this.log.debug('读取语言服务文件失败', { path, error })
      return null
    }
  }

  private offsetFromPosition(content: string, position: WorkbenchLanguageServicePosition): number {
    if (isNumber(position.offset)) {
      return Math.min(Math.max(0, position.offset), content.length)
    }

    const lines = content.split('\n')
    const lineIndex = Math.min(Math.max(0, position.line - 1), Math.max(0, lines.length - 1))
    const lineOffset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0)
    return Math.min(lineOffset + Math.max(0, position.column - 1), content.length)
  }

  private rangeFromTextSpan(
    snapshot: TypeScriptProjectSnapshot,
    fileName: string,
    textSpan: ts.TextSpan
  ): Nullable<WorkbenchLanguageServiceRange> {
    const content = snapshot.files.get(fileName) ?? this.safeReadFile(fileName)
    if (!isPresent(content)) {
      return null
    }

    const sourceFile = ts.createSourceFile(fileName, content, ts.ScriptTarget.Latest, true)
    const start = sourceFile.getLineAndCharacterOfPosition(textSpan.start)
    const end = sourceFile.getLineAndCharacterOfPosition(textSpan.start + textSpan.length)

    return {
      startLine: start.line + 1,
      startColumn: start.character + 1,
      endLine: end.line + 1,
      endColumn: end.character + 1,
    }
  }

  private locationFromTextSpan(
    snapshot: TypeScriptProjectSnapshot,
    fileName: string,
    textSpan: ts.TextSpan
  ): Nullable<WorkbenchLanguageServiceLocation> {
    const relativePath = this.relativePathFor(snapshot.projectRoot, fileName)
    const range = this.rangeFromTextSpan(snapshot, fileName, textSpan)
    if (!relativePath || !range) {
      return null
    }

    return {
      path: relativePath,
      line: range.startLine,
      column: range.startColumn,
      range,
    }
  }

  private diagnosticFromTypeScript(
    snapshot: TypeScriptProjectSnapshot,
    diagnostic: ts.Diagnostic
  ): Nullable<WorkbenchLanguageServiceDiagnostic> {
    if (!diagnostic.file ||!isNumber(diagnostic.start)) {
      return null
    }

    const range = this.rangeFromTextSpan(snapshot, diagnostic.file.fileName, {
      start: diagnostic.start,
      length: diagnostic.length ?? 1,
    })
    const relativePath = this.relativePathFor(snapshot.projectRoot, diagnostic.file.fileName)
    if (!range || !relativePath) {
      return null
    }

    return {
      path: relativePath,
      severity: diagnostic.category === ts.DiagnosticCategory.Error ? 'error' : 'warning',
      message: ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      source: 'typescript',
      range,
    }
  }

  private async getCodeGraphDefinitionFallback(
    projectRoot: string,
    request: WorkbenchLanguageServicePositionRequest
  ): Promise<WorkbenchLanguageServiceLocation[]> {
    if (!codeIntelligenceService.available) {
      return []
    }
    try {
      const absolutePath = this.resolveAbsoluteProjectPath(projectRoot, request.path)
      const content = this.safeReadFile(absolutePath) ?? ''
      const symbol = extractIdentifierAtPosition(
        content,
        request.position.line,
        request.position.column
      )
      if (!symbol.trim()) {
        return []
      }
      const graphLocations = await codeIntelligenceService.getDefinition({
        projectRoot,
        path: request.path,
        line: request.position.line,
        column: request.position.column,
        symbol,
      })
      return graphLocations.map((loc) => ({
        path: loc.path,
        line: loc.line,
        column: loc.column,
        range: {
          startLine: loc.line,
          startColumn: loc.column,
          endLine: loc.endLine,
          endColumn: loc.endColumn,
        },
      }))
    } catch {
      return []
    }
  }

  private relativePathFor(projectRoot: string, absolutePath: string): Nullable<string> {
    if (!this.pathResolver.isAllowedProjectPath(projectRoot, absolutePath)) {
      return null
    }

    return this.pathResolver.toProjectRelativePath(projectRoot, absolutePath)
  }
}

export { WorkbenchLanguageServices }
