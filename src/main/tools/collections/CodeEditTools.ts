/**
 * CodeEditTools — 语义级代码编辑工具集
 *
 * 解决 replace_text / apply_patch 在大文件多轮编辑场景下的核心痛点：
 *   1. read_symbol  — 按函数/类/变量名直接读取代码块，无需知道行号
 *   2. edit_symbol  — 按符号名整体替换函数体，不依赖精确文本匹配
 *   3. fuzzy_patch  — 模糊容错替换：用相似度匹配定位目标行，允许小幅漂移
 */

import { codeSymbolTools } from './code-edit/CodeSymbolTools'
import { fuzzyPatchTools } from './code-edit/FuzzyPatchTools'

/** workspace-edit 类别下的语义编辑补充工具集合。 */
export const codeEditTools = {
  /** 按符号读取代码块。 */
  read_symbol: codeSymbolTools.read_symbol,
  /** 按符号整体替换代码块。 */
  edit_symbol: codeSymbolTools.edit_symbol,
  /** 用相似度匹配做容错文本替换。 */
  fuzzy_patch: fuzzyPatchTools.fuzzy_patch,
}
