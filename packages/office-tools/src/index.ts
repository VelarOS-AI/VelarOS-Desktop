import '@velaros/core/extensions'
/**
 * office/index.ts — Office 子模块统一出口
 *
 * 聚合 Word / PPT / Excel / PDF 四个工具模块，对外暴露 officeTools 对象。
 */

export { createWordDocument } from './wordTool'
export { createPresentation } from './presentationTool'
export { createSpreadsheet } from './spreadsheetTool'
export { convertWordToPdf, convertPdfToWord, createLatexPdf, editPdfDocument } from './pdfTools'
export {
  AppError,
  basename,
  buildMissingSystemToolResult,
  buildWorkspaceMutationSkippedResult,
  commandExecutable,
  copyFile,
  copyOfficeOutput,
  createBrowserOnlineAlternative,
  createCommandFailureResult,
  dirname,
  extname,
  findAvailableCommand,
  findGeneratedPdf,
  getFileStats,
  isAbsolute,
  join,
  mkdir,
  mkdtemp,
  normalizeExtensionPath,
  outputPathSchema,
  prepareOfficeOutputPath,
  quoteShellArg,
  readdir,
  requireFromOfficeModule,
  resolve,
  resolveOfficeInputPath,
  resolveOfficeInputPathWithExtensions,
  rm,
  runOfficeSystemCommand,
  runWithDirectory,
  sep,
  tmpdir,
  toolRequiresWorkspace,
  writeFile,
  writeOfficeBuffer,
  z,
} from './officeShared'
export type {
  CreateWordDocumentInput,
  WordBlock,
  WordTableCellInput,
  WordTextRun,
} from './wordTool'
export type {
  CreatePresentationInput,
  PresentationSlideInput,
  PptElement,
  PptTextProps,
} from './presentationTool'
export type {
  CreateSpreadsheetInput,
  ExcelAlignment,
  ExcelBorders,
  ExcelCellInput,
  ExcelColumnDef,
  ExcelFill,
  ExcelFont,
  SpreadsheetSheetInput,
} from './spreadsheetTool'
export type {
  ConvertPdfToWordInput,
  ConvertWordToPdfInput,
  CreateLatexPdfInput,
  EditPdfDocumentInput,
  LatexCompiler,
  PdfMetadataInput,
  PdfTextStampInput,
} from './pdfTools'
export type { OfficeOutput, OfficeToolContext, ToolContext, VelaTool } from './officeShared'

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
