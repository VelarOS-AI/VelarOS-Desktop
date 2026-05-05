/**
 * office/index.ts — Office 子模块统一出口
 *
 * 聚合 Word / PPT / Excel / PDF 四个工具模块，对外暴露
 * 与原 OfficeTools.ts 兼容的 officeTools 对象。
 */

export { createWordDocument } from './wordTool'
export { createPresentation } from './presentationTool'
export { createSpreadsheet } from './spreadsheetTool'
export { convertWordToPdf, convertPdfToWord, createLatexPdf, editPdfDocument } from './pdfTools'

import { createWordDocument } from './wordTool'
import { createPresentation } from './presentationTool'
import { createSpreadsheet } from './spreadsheetTool'
import { convertWordToPdf, convertPdfToWord, createLatexPdf, editPdfDocument } from './pdfTools'

export const officeTools = {
  create_word_document: createWordDocument,
  create_presentation: createPresentation,
  create_spreadsheet: createSpreadsheet,
  convert_word_to_pdf: convertWordToPdf,
  convert_pdf_to_word: convertPdfToWord,
  create_latex_pdf: createLatexPdf,
  edit_pdf_document: editPdfDocument,
}
