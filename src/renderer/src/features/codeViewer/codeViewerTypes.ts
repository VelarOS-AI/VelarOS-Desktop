/**
 * 轻量代码查看器的公共类型。
 *
 * 这是 desktop 项目区终形（kernel-contract「Desktop 项目区收窄为纯粹面」）的查看层：
 * 文件树 + 文本编辑视图 + 轻量 diff + 预览渲染器拓展面（注册表声明式注入,
 * 见 codeViewerPreviewRegistry）。禁止引入 @velaros-ai/workbench——查看器内核只允许
 * 依赖 @velaros-ai/ui 零件与 CodeMirror 基础包,具体预览格式(office 等)由注册的
 * 拓展渲染器承载,内核只认注册表不认格式。
 */
import type { ReactNode } from 'react'

/** 每次显式跳转使用独立的对象，同一行也能再次定位。 */
export interface CodeViewerLineTarget {
  line: number
}

export interface CodeViewerFileRequest {
  path: string
  focusLine?: number
}

/** 工作台提供的非文件页签，只参与页签导航，不进入文件草稿。 */
export interface CodeViewerAuxiliaryTab {
  kind: 'auxiliary'
  id: string
  label: string
  icon: ReactNode
  content: ReactNode
  active: boolean
  onSelect(): void
  onClose(): void
}

/** 文本文件选项卡。virtual=true 表示只读改动快照；真实文件保留磁盘版本与草稿。 */
export interface CodeViewerFileTab {
  kind: 'file'
  id: string
  /** 展示与语法识别用的路径（工作区相对或绝对）。 */
  path: string
  label: string
  content: string
  truncated: boolean
  binary?: boolean
  virtual?: boolean
  /** 打开后希望滚动到的 1-based 行号（来自源码链接或内容搜索）。 */
  lineTarget?: CodeViewerLineTarget
  projectRoot?: string
  revision?: string
  diskContent?: string
  externalContent?: string
  externalRevision?: string
}

/** 只读 diff 选项卡（before/after 全文来自聊天改动预览快照）。 */
interface CodeViewerDiffTab {
  kind: 'diff'
  id: string
  path: string
  label: string
  beforeContent: string
  afterContent: string
}

/** 预览渲染器拿到的文件负载：二进制字节 + 元数据（由宿主 stage 经读取通道取得）。 */
export interface CodeViewerPreviewFile {
  /** 绝对路径（降级「系统默认应用打开」用）。 */
  path: string
  label: string
  size: number
  mediaType: string
  data: Uint8Array
}

/** 二进制预览选项卡：内容交给注册表命中的拓展渲染器（office 等）呈现。 */
export interface CodeViewerPreviewTab {
  kind: 'preview'
  projectRoot?: LooseOptional<string>
  id: string
  /** 展示路径（工作区相对或绝对,文件树选中态用）。 */
  path: string
  label: string
  /** 注册表命中的渲染器 id。 */
  rendererId: string
  /** 读取成功的文件负载;读取失败时为 null,pane 走降级卡（提示 + 系统默认应用打开）。 */
  file: Nullable<CodeViewerPreviewFile>
  /** 读取失败原因（file 为 null 时展示）。 */
  loadError?: string
  /** 降级外开用的绝对路径。 */
  absolutePath: string
}

/** 切回会话时先恢复标签位置，选中后再读取内容。 */
interface CodeViewerPendingTab {
  kind: 'pending'
  id: string
  path: string
  label: string
  projectRoot?: LooseOptional<string>
  lineTarget?: CodeViewerLineTarget
  loadError?: string
}

export type CodeViewerContentTab =
  | CodeViewerFileTab
  | CodeViewerDiffTab
  | CodeViewerPreviewTab
  | CodeViewerPendingTab

export type CodeViewerGitStatusKind = 'added' | 'deleted' | 'modified'

/** 相对路径 → git 状态；目录条目按祖先前缀滚算。 */
export type CodeViewerGitDecorations = ReadonlyMap<string, CodeViewerGitStatusKind>

export const EMPTY_CODE_VIEWER_GIT_DECORATIONS: CodeViewerGitDecorations = new Map()
