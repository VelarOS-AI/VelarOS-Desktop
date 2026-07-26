/**
 * Desktop 聊天页轻量项目搜索和知识投影的内部合同。
 *
 * 它不是 Workbench IPC，也不暴露 IDE 写入能力。
 */
export interface ProjectIndexRequest {
  projectRoot: string
  path?: string
  includeHidden?: boolean
  maxDepth?: number
  maxFiles?: number
  maxFileBytes?: number
  maxCharsPerFile?: number
}

export interface ProjectIndexedTextFile {
  path: string
  content: string
  size: number
  modifiedAt: number
  totalLines: number
  truncated: boolean
}

export interface ProjectIndexResult {
  projectRoot: string
  path: string
  files: ProjectIndexedTextFile[]
  scannedFiles: number
  skippedFiles: number
  truncated: boolean
}

export type ProjectKnowledgeIndexState = 'indexing' | 'ready' | 'not-indexed' | 'failed'
export type ProjectKnowledgeIndexPhase =
  | 'not-indexed'
  | 'scanning-project'
  | 'building-codegraph'
  | 'syncing-knowledge'
  | 'writing-memory'
  | 'ready'
  | 'failed'

export interface ProjectCodeIndexDiagnostics {
  providerId: string
  providerLabel: string
  version: Nullable<string>
  initialized: boolean
  indexing: boolean
  watching: boolean
  fileCount: number
  nodeCount: number
  edgeCount: number
  frameworks: string[]
  backend: Nullable<string>
  journalMode: Nullable<string>
  pendingFileCount: number
  lastError: Nullable<string>
  skipped?: boolean
}

export interface ProjectKnowledgeIndexStatus {
  projectRoot: string
  projectId: string
  projectName: string
  status: ProjectKnowledgeIndexState
  phase: ProjectKnowledgeIndexPhase
  memoryId: Nullable<string>
  indexedAt: Nullable<number>
  startedAt: Nullable<number>
  updatedAt: Nullable<number>
  scannedFiles: number
  indexedFiles: number
  skippedFiles: number
  error: Nullable<string>
  packageName: Nullable<string>
  packageManager: Nullable<string>
  keyFileCount: number
  likelyCommandCount: number
  sourceRootCount: number
  languages: string[]
  codeIndex?: LooseOptional<ProjectCodeIndexDiagnostics>
}

export type ProjectCodeGraphMode = 'full' | 'local'

export interface ProjectCodeGraphNode {
  id: string
  label: string
  path: string
  language: string
  kind: string
}

export interface ProjectCodeGraphEdge {
  from: string
  to: string
  kind: string
}

export interface ProjectCodeGraphRequest {
  projectRoot: string
  mode: ProjectCodeGraphMode
  centerPath?: string
  depth?: number
  maxNodes?: number
}

export interface ProjectCodeGraphResult {
  projectRoot: string
  mode: ProjectCodeGraphMode
  nodes: ProjectCodeGraphNode[]
  edges: ProjectCodeGraphEdge[]
  truncated: boolean
}
