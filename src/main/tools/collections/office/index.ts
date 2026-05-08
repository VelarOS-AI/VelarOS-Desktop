/**
 * office/index.ts — Office 子模块统一出口
 *
 * 聚合 Word / PPT / Excel / PDF 四个工具模块，对外暴露 officeTools 对象。
 */

export { createWordDocument } from './wordTool'
export { createPresentation } from './presentationTool'
export { createSpreadsheet } from './spreadsheetTool'
export { convertWordToPdf, convertPdfToWord, createLatexPdf, editPdfDocument } from './pdfTools'

import { createWordDocument } from './wordTool'
import { createPresentation } from './presentationTool'
import { createSpreadsheet } from './spreadsheetTool'
import { convertWordToPdf, convertPdfToWord, createLatexPdf, editPdfDocument } from './pdfTools'

/** office 类别公开工具集合。 */
export const officeTools = {
  /** 生成 Word 文档。 */
  create_word_document: createWordDocument,
  /** 生成 PowerPoint 演示文稿。 */
  create_presentation: createPresentation,
  /** 生成 Excel 工作簿。 */
  create_spreadsheet: createSpreadsheet,
  /** Word 转 PDF。 */
  convert_word_to_pdf: convertWordToPdf,
  /** PDF 转 Word。 */
  convert_pdf_to_word: convertPdfToWord,
  /** LaTeX 编译 PDF。 */
  create_latex_pdf: createLatexPdf,
  /** 编辑/处理 PDF 文档。 */
  edit_pdf_document: editPdfDocument,
}
