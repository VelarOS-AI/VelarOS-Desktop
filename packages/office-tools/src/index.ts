import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

/**
 * office/index.ts — Office 子模块统一出口
 *
 * 聚合 Word / PPT / Excel / PDF 四个工具模块，对外暴露 officeTools 对象。
 */

export type {
  NormalizedWordInput,
  NormalizeWordInputResult,
  OfficeOutput,
  OfficeToolContext,
  ToolContext,
  VelaTool,
} from './officeShared'
export {
  AppError,
  basename,
  buildMissingSystemToolResult,
  buildWorkspaceMutationSkippedResult,
  cleanupNormalizedWordInput,
  commandExecutable,
  copyFile,
  copyOfficeOutput,
  createBrowserOnlineAlternative,
  createCommandFailureResult,
  dirname,
  extname,
  findAvailableCommand,
  findGeneratedOfficeFile,
  findGeneratedPdf,
  getFileStats,
  isAbsolute,
  join,
  mkdir,
  mkdtemp,
  normalizeExtensionPath,
  normalizeWordInputToDocx,
  outputPathSchema,
  prepareOfficeOutputPath,
  readdir,
  requireFromOfficeModule,
  resolve,
  resolveLibreOfficeCommand,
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
  ConvertPdfToWordInput,
  ConvertWordToPdfInput,
  CreateLatexPdfInput,
  EditPdfDocumentInput,
  LatexCompiler,
  PdfMetadataInput,
  PdfTextStampInput,
} from './pdfTools'
export { convertPdfToWord, convertWordToPdf, createLatexPdf, editPdfDocument } from './pdfTools'
export type {
  CreatePresentationInput,
  PptElement,
  PptTextProps,
  PresentationSlideInput,
  PresentationTemplate,
} from './presentationTool'
export { createPresentation } from './presentationTool'
export type { PreviewOfficeDocumentInput } from './previewTool'
export { previewOfficeDocument } from './previewTool'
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
export { createSpreadsheet } from './spreadsheetTool'
export type {
  CreateWordDocumentInput,
  WordBlock,
  WordDocumentMetadata,
  WordDocumentProfile,
  WordTableCellInput,
  WordTextRun,
} from './wordTool'
export { createWordDocument } from './wordTool'

import { convertPdfToWord, convertWordToPdf, createLatexPdf, editPdfDocument } from './pdfTools'
import { createPresentation } from './presentationTool'
import { previewOfficeDocument } from './previewTool'
import { createSpreadsheet } from './spreadsheetTool'
import { createWordDocument } from './wordTool'

/** office 类别公开工具集合。 */
const rawOfficeTools = {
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
  /** 解析并生成 Office HTML 预览。 */
  preview_office_document: previewOfficeDocument,
}

export const officeTools = structureToolDescriptionsForCategory(rawOfficeTools, 'office')
