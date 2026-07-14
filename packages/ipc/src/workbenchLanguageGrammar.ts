/**
 * Workbench 语法插件（Java/C++/Go/Rust 等非内置 CodeMirror 语法）的下载/目录契约。
 *
 * 这些语法不随 App 内置发布，由 LanguageGrammarInstaller 从 artifact base 运行时下载到 userData，
 * 渲染进程经 velaros-grammar:// 协议动态 import 加载。类型放在 ipc 包供主/渲染两侧共享。
 */

/** 语法下载阶段（对齐 AppResourcePluginInstallPhase 的语义子集）。 */
export type WorkbenchLanguageGrammarInstallPhase = 'downloading' | 'verifying' | 'failed'

export interface WorkbenchLanguageGrammarInstallState {
  phase: WorkbenchLanguageGrammarInstallPhase
  /** 0-100，仅 downloading 且已知总大小时存在。 */
  percent?: number
  error?: string
}

export interface WorkbenchLanguageGrammarRecord {
  /** 语言 id，对应 workbenchLanguageServices 的 plugin service id（java/cpp/go/rust）。 */
  id: string
  /** 已安装到 userData（velaros-grammar:// 可加载）。 */
  installed: boolean
  /** 已安装版本（来自下载 manifest）。 */
  version?: string
  /** 进行中/失败的安装状态。 */
  install?: WorkbenchLanguageGrammarInstallState
}

export interface WorkbenchLanguageGrammarCatalog {
  generatedAt: number
  /** 渲染进程加载语法前需填充的共享运行时全局名（来自 manifest.runtimeGlobal）。 */
  runtimeGlobal: string
  grammars: WorkbenchLanguageGrammarRecord[]
}

export interface WorkbenchInstallLanguageGrammarRequest {
  id: string
}
