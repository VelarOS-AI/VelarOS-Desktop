import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

/**
 * office/index.ts — Office 子模块统一出口
 *
 * 聚合 Word / PPT / Excel / PDF 四个工具模块，对外暴露 officeTools 对象。
 */

export {
  MarkItDownBinaryResolver,
  markItDownBinaryResolver,
  type MarkItDownBinaryResolverOptions,
  type MarkItDownLaunchSpec,
} from './markitdownResolver'
export type { ConvertDocumentToMarkdownInput } from './markitdownTool'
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
export type {
  CreatePresentationInput,
  PptElement,
  PptTextProps,
  PresentationSlideInput,
  PresentationTemplate,
} from './presentationTool'
export type { PreviewOfficeDocumentInput } from './previewTool'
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
  CreateWordDocumentInput,
  WordBlock,
  WordDocumentMetadata,
  WordDocumentProfile,
  WordTableCellInput,
  WordTextRun,
} from './wordTool'

import { markitdownTools } from './markitdown.tool'
import { pdfTools } from './pdf.tool'
import { presentationTools } from './presentation.tool'
import { previewTools } from './preview.tool'
import { spreadsheetTools } from './spreadsheet.tool'
import { wordTools } from './word.tool'

/** office 类别公开工具集合。 */
const rawOfficeTools = {
  ...wordTools,
  ...presentationTools,
  ...spreadsheetTools,
  ...pdfTools,
  ...previewTools,
  ...markitdownTools,
}

export const officeTools = structureToolDescriptionsForCategory(rawOfficeTools, 'office')
