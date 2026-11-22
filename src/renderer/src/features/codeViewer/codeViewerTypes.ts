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

/**
 * 编辑区右侧附加选项卡（worker 线程面板 / 技能预览 / mod 面板）。
 *
 * 这是**壳 `ui.sidePanels` 注册表的投影**（蓝图 §10.6），不是宿主随手拼的数组：
 * 唯一的生产者是 `projectShellSidePanelsToAuxiliaryTabs`。
 * （随迁移删掉了自由字符串 `kind`——它从来没有消费者，注册项的身份现在由贡献 id 与 `source` 承担。）
 */
export interface CodeViewerAuxiliaryTab {
  id: string
  title: string
  label: ReactNode
  icon?: ReactNode
  active: boolean
  onSelect: () => void
  onClose: () => void
  content: ReactNode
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
  /** 打开后希望滚动到的 1-based 行号（来自内容搜索命中）。 */
  focusLine?: number
  projectRoot?: string
  revision?: string
  diskContent?: string
  externalContent?: string
  externalRevision?: string
}

/** 只读 diff 选项卡（before/after 全文来自聊天改动预览快照）。 */
export interface CodeViewerDiffTab {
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

export type CodeViewerContentTab = CodeViewerFileTab | CodeViewerDiffTab | CodeViewerPreviewTab

export type CodeViewerGitStatusKind = 'added' | 'deleted' | 'modified'

/** 相对路径 → git 状态；目录条目按祖先前缀滚算。 */
export type CodeViewerGitDecorations = ReadonlyMap<string, CodeViewerGitStatusKind>

export const EMPTY_CODE_VIEWER_GIT_DECORATIONS: CodeViewerGitDecorations = new Map()
