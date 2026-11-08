/**
 * Desktop 聊天页项目侧栏的窄 IPC 契约：文件树、内容读取与保存、搜索。
 *
 * IDE 编辑、语言服务、Git 工具窗、终端会话和本地历史不属于 Desktop；命令台在后台任务的契约里。
 */
export interface WorkspaceProjectDirectoryEntry {
  name: string
  path: string
  type: 'directory' | 'file'
  size: Nullable<number>
  modifiedAt: Nullable<number>
  hasChildren: boolean
  gitIgnored?: boolean
}

interface WorkspaceProjectRequest {
  sessionId: string
  projectRoot: string
}

export interface WorkspaceProjectListDirectoryRequest extends WorkspaceProjectRequest {
  path?: string
  includeHidden?: boolean
  limit?: number
}

export interface WorkspaceProjectListDirectoryResult {
  projectRoot: string
  path: string
  entries: WorkspaceProjectDirectoryEntry[]
  truncated: boolean
}

export interface WorkspaceProjectReadFileRequest extends WorkspaceProjectRequest {
  path: string
  maxChars?: number
}

export interface WorkspaceProjectReadFileResult {
  projectRoot: string
  path: string
  content: string
  size: number
  modifiedAt: number
  totalLines: number
  truncated: boolean
  /** 完整原始字节的指纹；保存时用于检测外部修改。 */
  revision: string
}

export interface WorkspaceProjectWriteFileRequest extends WorkspaceProjectRequest {
  path: string
  content: string
  expectedRevision: string
}

export interface WorkspaceProjectWatchRequest extends WorkspaceProjectRequest {
  subscriptionId: string
  enabled: boolean
}

export interface WorkspaceProjectSearchEntriesRequest extends WorkspaceProjectRequest {
  query: string
  path?: string
  includeHidden?: boolean
  limit?: number
  maxDepth?: number
}

export interface WorkspaceProjectSearchEntriesResult {
  projectRoot: string
  query: string
  entries: WorkspaceProjectDirectoryEntry[]
  truncated: boolean
}

export interface WorkspaceProjectContentSearchMatch {
  path: string
  line: number
  column: number
  excerpt: string
}

export interface WorkspaceProjectSearchContentRequest extends WorkspaceProjectRequest {
  query: string
  path?: string
  includeHidden?: boolean
  limit?: number
  maxDepth?: number
  maxResultsPerFile?: number
}

export interface WorkspaceProjectSearchContentResult {
  projectRoot: string
  query: string
  matches: WorkspaceProjectContentSearchMatch[]
  truncated: boolean
}
