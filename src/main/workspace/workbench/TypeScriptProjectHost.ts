import { type Dirent, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

import * as ts from 'typescript'

const TypeScriptExtensions = new Set(['.ts', '.tsx', '.js', '.jsx', '.cts', '.mts', '.cjs', '.mjs'])
const MaxTypeScriptProjectFiles = 2000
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

export interface TypeScriptProjectConfig {
  projectRoot: string
  configPath: Nullable<string>
  compilerOptions: ts.CompilerOptions
  fileNames: string[]
}

interface TypeScriptProjectCacheEntry {
  config: TypeScriptProjectConfig
  diskFiles: Map<string, string>
}

interface PooledTypeScriptProject {
  projectRoot: string
  compilerOptions: ts.CompilerOptions
  diskFiles: Map<string, string>
  liveFiles: Map<string, string>
  fileVersions: Map<string, number>
  overlayPaths: Set<string>
  service: ts.LanguageService
}

const projectCache = new Map<string, TypeScriptProjectCacheEntry>()
const pooledProjects = new Map<string, PooledTypeScriptProject>()

function extensionWithDot(path: string): string {
  const index = path.lastIndexOf('.')
  return index === -1 ? '' : path.slice(index).toLowerCase()
}

function safeReadFile(path: string): Nullable<string> {
  try {
    if (!existsSync(path) || !statSync(path).isFile()) return null
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function findTypeScriptConfigPath(
  projectRoot: string,
  requestAbsolutePath: string
): Nullable<string> {
  const configNames = ['tsconfig.json', 'jsconfig.json'] as const
  let directory = dirname(requestAbsolutePath)

  while (directory.startsWith(projectRoot)) {
    for (const configName of configNames) {
      const configPath = resolve(directory, configName)
      if (existsSync(configPath)) return configPath
    }

    if (directory === projectRoot) break
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }

  for (const configName of configNames) {
    const configPath = resolve(projectRoot, configName)
    if (existsSync(configPath)) return configPath
  }

  return null
}

function parseTypeScriptConfigFile(configPath: string): Nullable<ts.ParsedCommandLine> {
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile)
  if (configFile.error) return null

  return ts.parseJsonConfigFileContent(
    configFile.config,
    ts.sys,
    dirname(configPath),
    undefined,
    configPath
  )
}

function findOwningReferencedConfigPath(
  configPath: string,
  requestAbsolutePath: string,
  visited = new Set<string>()
): Nullable<string> {
  if (visited.has(configPath)) return null
  visited.add(configPath)

  const parsed = parseTypeScriptConfigFile(configPath)
  if (!parsed) return null

  for (const reference of parsed.projectReferences ?? []) {
    const referencedConfigPath = ts.resolveProjectReferencePath(reference)
    const owningConfigPath = findOwningReferencedConfigPath(
      referencedConfigPath,
      requestAbsolutePath,
      visited
    )
    if (owningConfigPath) return owningConfigPath
  }

  return parsed.fileNames.includes(requestAbsolutePath) ? configPath : null
}

function parseTypeScriptProjectConfig(
  projectRoot: string,
  requestAbsolutePath: string
): TypeScriptProjectConfig {
  const discoveredConfigPath = findTypeScriptConfigPath(projectRoot, requestAbsolutePath)
  const configPath = discoveredConfigPath
    ? (findOwningReferencedConfigPath(discoveredConfigPath, requestAbsolutePath) ??
      discoveredConfigPath)
    : null
  const fallbackOptions: ts.CompilerOptions = {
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

  if (!configPath)
    return {
      projectRoot,
      configPath: null,
      compilerOptions: fallbackOptions,
      fileNames: [],
    }

  const parsed = parseTypeScriptConfigFile(configPath)
  if (!parsed)
    return {
      projectRoot,
      configPath,
      compilerOptions: fallbackOptions,
      fileNames: [],
    }

  return {
    projectRoot,
    configPath,
    compilerOptions: {
      ...parsed.options,
      noEmit: true,
      skipLibCheck: parsed.options.skipLibCheck ?? true,
    },
    fileNames: parsed.fileNames,
  }
}

function collectTypeScriptFilesFromDisk(projectRoot: string): Map<string, string> {
  const files = new Map<string, string>()

  const visit = (directory: string): void => {
    if (files.size >= MaxTypeScriptProjectFiles) return

    let entries: Dirent[]
    try {
      entries = readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of entries) {
      if (files.size >= MaxTypeScriptProjectFiles) return

      if (entry.isDirectory()) {
        if (!SkippedDirectoryNames.has(entry.name)) {
          visit(resolve(directory, entry.name))
        }
        continue
      }

      if (!entry.isFile()) continue

      const absolutePath = resolve(directory, entry.name)
      if (!TypeScriptExtensions.has(extensionWithDot(absolutePath))) continue

      const content = safeReadFile(absolutePath)
      if (content != null) {
        files.set(absolutePath, content)
      }
    }
  }

  visit(projectRoot)
  return files
}

function collectTypeScriptFilesFromConfig(
  config: TypeScriptProjectConfig,
  requestAbsolutePath: string,
  priorityPaths: string[]
): Map<string, string> {
  const files = new Map<string, string>()
  const seen = new Set<string>()

  const addFile = (absolutePath: string): void => {
    if (files.size >= MaxTypeScriptProjectFiles || seen.has(absolutePath)) return
    if (!TypeScriptExtensions.has(extensionWithDot(absolutePath))) return

    const content = safeReadFile(absolutePath)
    if (content == null) return

    seen.add(absolutePath)
    files.set(absolutePath, content)
  }

  for (const path of priorityPaths) {
    addFile(path)
  }

  addFile(requestAbsolutePath)

  if (config.fileNames.length > 0) {
    for (const fileName of config.fileNames) {
      addFile(fileName)
    }
    return files
  }

  for (const [path, content] of collectTypeScriptFilesFromDisk(config.projectRoot)) {
    if (files.size >= MaxTypeScriptProjectFiles) break
    if (seen.has(path)) continue
    seen.add(path)
    files.set(path, content)
  }

  return files
}

function getProjectCacheKey(projectRoot: string, configPath: Nullable<string>): string {
  return `${projectRoot}\0${configPath ?? 'default'}`
}

function getOrCreateProjectCache(
  projectRoot: string,
  requestAbsolutePath: string,
  priorityPaths: string[]
): TypeScriptProjectCacheEntry {
  const config = parseTypeScriptProjectConfig(projectRoot, requestAbsolutePath)
  const cacheKey = getProjectCacheKey(projectRoot, config.configPath)
  const cached = projectCache.get(cacheKey)
  if (cached) return cached

  const diskFiles = collectTypeScriptFilesFromConfig(config, requestAbsolutePath, priorityPaths)
  const entry: TypeScriptProjectCacheEntry = { config, diskFiles }
  projectCache.set(cacheKey, entry)
  return entry
}

function setPooledFile(project: PooledTypeScriptProject, fileName: string, content: string): void {
  // Only bump the version when the content actually changes. Stable versions let the
  // TypeScript language service reuse its cached parse/type-check results for every
  // untouched file instead of rebuilding the whole program on each request.
  if (project.liveFiles.get(fileName) === content) return
  project.liveFiles.set(fileName, content)
  project.fileVersions.set(fileName, (project.fileVersions.get(fileName) ?? 0) + 1)
}

function createLanguageServiceHost(project: PooledTypeScriptProject): ts.LanguageServiceHost {
  return {
    getCompilationSettings: () => project.compilerOptions,
    getScriptFileNames: () => [...project.liveFiles.keys()],
    getScriptVersion: (fileName) => String(project.fileVersions.get(fileName) ?? 0),
    getScriptSnapshot: (fileName) => {
      const content =
        project.liveFiles.get(fileName) ?? safeReadFile(fileName) ?? ts.sys.readFile(fileName)
      return content == null ? undefined : ts.ScriptSnapshot.fromString(content)
    },
    getCurrentDirectory: () => project.projectRoot,
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    fileExists: (fileName) => project.liveFiles.has(fileName) || ts.sys.fileExists(fileName),
    readFile: (fileName) => project.liveFiles.get(fileName) ?? ts.sys.readFile(fileName),
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
    useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
    getNewLine: () => ts.sys.newLine,
    getProjectReferences: () => undefined,
  }
}

export function clearTypeScriptProjectCache(projectRoot?: string): void {
  if (!projectRoot) {
    projectCache.clear()
    pooledProjects.clear()
    return
  }

  for (const key of projectCache.keys()) {
    if (key.startsWith(`${projectRoot}\0`)) {
      projectCache.delete(key)
    }
  }

  for (const key of pooledProjects.keys()) {
    if (key.startsWith(`${projectRoot}\0`)) {
      pooledProjects.delete(key)
    }
  }
}

export function acquireTypeScriptLanguageService(
  projectRoot: string,
  requestAbsolutePath: string,
  priorityPaths: string[],
  overlayFiles: Map<string, string>,
  preserveExistingOverlays = false
): {
  service: ts.LanguageService
  files: Map<string, string>
  compilerOptions: ts.CompilerOptions
} {
  const cacheEntry = getOrCreateProjectCache(projectRoot, requestAbsolutePath, priorityPaths)
  const poolKey = getProjectCacheKey(projectRoot, cacheEntry.config.configPath)

  let project = pooledProjects.get(poolKey)
  if (!project) {
    const liveFiles = new Map(cacheEntry.diskFiles)
    const fileVersions = new Map<string, number>()
    for (const [path] of liveFiles) {
      fileVersions.set(path, 1)
    }

    const draft: PooledTypeScriptProject = {
      projectRoot,
      compilerOptions: cacheEntry.config.compilerOptions,
      diskFiles: cacheEntry.diskFiles,
      liveFiles,
      fileVersions,
      overlayPaths: new Set(),
      service: null as unknown as ts.LanguageService,
    }
    draft.service = ts.createLanguageService(createLanguageServiceHost(draft))
    project = draft
    pooledProjects.set(poolKey, project)
  }

  // Reconcile only the dirty (overlay) files against the previous request. Disk files
  // keep their existing versions untouched so TypeScript preserves its incremental caches.
  const nextOverlayPaths = preserveExistingOverlays
    ? new Set(project.overlayPaths)
    : new Set<string>()
  for (const [path, content] of overlayFiles) {
    if (!TypeScriptExtensions.has(extensionWithDot(path))) continue
    setPooledFile(project, path, content)
    nextOverlayPaths.add(path)
  }

  for (const path of preserveExistingOverlays ? [] : project.overlayPaths) {
    if (nextOverlayPaths.has(path)) continue

    const diskContent = project.diskFiles.get(path)
    if (diskContent == null) {
      project.liveFiles.delete(path)
      project.fileVersions.delete(path)
    } else {
      setPooledFile(project, path, diskContent)
    }
  }

  project.overlayPaths = nextOverlayPaths

  return {
    service: project.service,
    files: project.liveFiles,
    compilerOptions: project.compilerOptions,
  }
}

export { extensionWithDot, safeReadFile, TypeScriptExtensions }
