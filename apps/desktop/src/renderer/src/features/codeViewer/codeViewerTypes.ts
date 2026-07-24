/**
 * 轻量代码查看器的公共类型。
 *
 * 这是 desktop 项目区终形（kernel-contract「Desktop 项目区收窄为纯粹面」）的查看层：
 * 纯读文件树 + 只读代码视图 + 轻量 diff。禁止引入 @velaros/workbench——查看器只允许
 * 依赖 @velaros/ui 零件与 CodeMirror 只读基础包。
 */
import type { ReactNode } from 'react'

/** 编辑区右侧附加选项卡（worker 线程面板 / 技能预览等,内容由宿主注入）。 */
export interface CodeViewerAuxiliaryTab {
  id: string
  title: string
  label: ReactNode
  icon?: ReactNode
  active: boolean
  kind?: string
  onSelect: () => void
  onClose: () => void
  content: ReactNode
}

/** 只读文件选项卡。virtual=true 表示内容来自改动预览快照而非磁盘。 */
export interface CodeViewerFileTab {
  kind: 'file'
  id: string
  /** 展示与语法识别用的路径（工作区相对或绝对）。 */
  path: string
  label: string
  content: string
  truncated: boolean
  virtual?: boolean
  /** 打开后希望滚动到的 1-based 行号（来自内容搜索命中）。 */
  focusLine?: number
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

export type CodeViewerContentTab = CodeViewerFileTab | CodeViewerDiffTab

export type CodeViewerGitStatusKind = 'added' | 'deleted' | 'modified'

/** 相对路径 → git 状态；目录条目按祖先前缀滚算。 */
export type CodeViewerGitDecorations = ReadonlyMap<string, CodeViewerGitStatusKind>

export const EMPTY_CODE_VIEWER_GIT_DECORATIONS: CodeViewerGitDecorations = new Map()
