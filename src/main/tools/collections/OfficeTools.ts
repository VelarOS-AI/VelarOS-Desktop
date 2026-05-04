import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, resolve, sep } from 'node:path'
import {
  AlignmentType,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlign,
  WidthType,
  type FileChild,
  type IParagraphOptions,
  type IRunOptions,
  type ITableCellOptions,
} from 'docx'
import { Workbook, type CellHyperlinkValue, type CellValue } from 'exceljs'
import JSZip from 'jszip'
import { degrees, PDFDocument, rgb, StandardFonts, type PDFPage, type RGB } from 'pdf-lib'
import PptxGenJS from 'pptxgenjs'
import { z } from 'zod'
import { AppError } from '@shared/error'
import { getRelativePathInsideRoot } from '@shared/utils/PathContainmentHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
} from '@shared/constants/workspaceVisibility'
import type {
  SystemCommandResult,
  SystemEnvironmentCommandAvailability,
  SystemToolInstallAlternative,
  SystemToolInstallSuggestion,
} from '@shared/types'
import type { ToolContext, VelaTool, WorkspaceAuthorizationDecision } from '../ToolTypes'

type OfficeToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

const requireFromOfficeTools = createRequire(import.meta.url)

function buildWorkspaceMutationSkippedResult(
  authorization: WorkspaceAuthorizationDecision
): Record<string, unknown> {
  return {
    approved: false,
    skipped: true,
    changed: false,
    rootPath: authorization.rootPath,
    rejectionMessage: authorization.rejectionMessage,
    message: authorization.message,
  }
}

type OfficeOutput = {
  path: string
  bytes: number
  created: boolean
  changed: boolean
  kind: 'docx' | 'pptx' | 'xlsx' | 'pdf'
}

// ─────────────────────────────────────────────
// Word types
// ─────────────────────────────────────────────

type WordTextRun = {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string // 6-digit hex, no #
  highlight?:
    | 'yellow'
    | 'green'
    | 'cyan'
    | 'magenta'
    | 'blue'
    | 'red'
    | 'darkBlue'
    | 'darkCyan'
    | 'darkGreen'
    | 'darkMagenta'
    | 'darkRed'
    | 'darkYellow'
    | 'darkGray'
    | 'lightGray'
    | 'black'
  fontSize?: number // half-points, e.g. 24 = 12pt
  font?: string
  superScript?: boolean
  subScript?: boolean
  link?: string // makes this run a hyperlink
  break?: number // number of line breaks after
}

type WordTableCellInput = {
  text?: string
  runs?: WordTextRun[]
  bold?: boolean
  color?: string
  bgColor?: string // 6-digit hex fill
  align?: 'left' | 'center' | 'right' | 'justify'
  verticalAlign?: 'top' | 'center' | 'bottom'
  columnSpan?: number
  rowSpan?: number
}

type WordBlock =
  | {
      kind: 'heading'
      text: string
      level?: 1 | 2 | 3
      color?: string
      align?: 'left' | 'center' | 'right'
    }
  | {
      kind: 'paragraph'
      /** Plain text - newlines become separate paragraphs */
      text?: string
      /** Rich runs - overrides text */
      runs?: WordTextRun[]
      align?: 'left' | 'center' | 'right' | 'justify'
      spaceBefore?: number
      spaceAfter?: number
      indent?: number
    }
  | {
      kind: 'bullets'
      items: Array<string | { text: string; runs?: WordTextRun[]; level?: number }>
    }
  | {
      kind: 'table'
      rows: WordTableCellInput[][]
      header?: boolean
      headerBgColor?: string
      borderColor?: string
      widthPct?: number
    }
  | {
      kind: 'pageBreak'
    }

type CreateWordDocumentInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  /**
   * Prefer structured blocks for precise layout. For long-form documents the model may pass
   * Markdown/plain text here; the tool normalizes it into headings, paragraphs, bullets, and
   * simple markdown tables.
   */
  blocks?: WordBlock[] | string
  /** Long-form Markdown/plain text alternative to blocks. */
  content?: string
  overwrite?: boolean
  appendMode?: boolean
}

// ─────────────────────────────────────────────
// PPT types
// ─────────────────────────────────────────────

type PptTextProps = {
  text: string
  options?: PptxGenJS.TextPropsOptions
}

type PptElement =
  | {
      kind: 'text'
      /** Either a plain string or rich TextProps array */
      value: string | PptTextProps[]
      x: number
      y: number
      w: number
      h: number
      options?: PptxGenJS.TextPropsOptions
    }
  | {
      kind: 'table'
      rows: PptxGenJS.TableRow[]
      x: number
      y: number
      w: number
      h: number
      options?: PptxGenJS.TableProps
    }
  | {
      kind: 'shape'
      shape: keyof typeof PptxGenJS.ShapeType | string
      x: number
      y: number
      w: number
      h: number
      options?: PptxGenJS.ShapeProps
    }
  | {
      kind: 'image'
      /** base64-encoded image data */
      data: string
      /** image MIME type, e.g. 'png', 'jpeg', 'gif', 'svg' */
      type?: 'png' | 'jpeg' | 'gif' | 'svg' | 'bmp' | 'webp'
      x: number
      y: number
      w: number
      h: number
      options?: PptxGenJS.ImageProps
    }

type PresentationSlideInput = {
  background?: { color?: string; path?: string; data?: string }
  elements: PptElement[]
  notes?: string
}

type CreatePresentationInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  layout?: 'LAYOUT_4x3' | 'LAYOUT_16x9' | 'LAYOUT_16x10' | 'LAYOUT_WIDE'
  rtlMode?: boolean
  theme?: PptxGenJS.ThemeProps
  /**
   * Prefer structured slides for precise layout. Markdown/plain text is accepted for long-form
   * decks and is normalized into simple title/body slides.
   */
  slides?: PresentationSlideInput[] | string
  /** Long-form Markdown/plain text alternative to slides. */
  content?: string
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// Excel types
// ─────────────────────────────────────────────

type ExcelFont = {
  name?: string
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean | 'none' | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting'
  strike?: boolean
  color?: string // ARGB hex e.g. 'FFFF0000'
}

type ExcelFill =
  | { type: 'pattern'; pattern?: string; fgColor?: string; bgColor?: string }
  | {
      type: 'gradient'
      gradient?: 'angle' | 'path'
      degree?: number
      stops?: Array<{ position: number; color: string }>
    }

type ExcelBorderSide = {
  style?:
    | 'thin'
    | 'dotted'
    | 'hair'
    | 'medium'
    | 'double'
    | 'thick'
    | 'dashed'
    | 'dashDot'
    | 'dashDotDot'
    | 'slantDashDot'
    | 'mediumDashed'
    | 'mediumDashDotDot'
    | 'mediumDashDot'
  color?: string // ARGB hex
}

type ExcelBorders = {
  top?: ExcelBorderSide
  left?: ExcelBorderSide
  bottom?: ExcelBorderSide
  right?: ExcelBorderSide
}

type ExcelAlignment = {
  horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed'
  vertical?: 'top' | 'middle' | 'bottom' | 'distributed' | 'justify'
  wrapText?: boolean
  shrinkToFit?: boolean
  indent?: number
  textRotation?: number
}

type ExcelCellInput =
  | string
  | number
  | boolean
  | null
  | {
      value?: string | number | boolean | null
      /** ISO 8601 datetime string, converted to an Excel date cell value */
      dateValue?: string
      /** formula string without leading =, e.g. "SUM(A1:A5)" */
      formula?: string
      /** Number format string, e.g. '#,##0.00', 'yyyy-mm-dd', '"$"#,##0.00' */
      numFmt?: string
      font?: ExcelFont
      fill?: ExcelFill
      border?: ExcelBorders
      alignment?: ExcelAlignment
      /** Row height in points (applied to the row of this cell, first cell in row wins) */
      rowHeight?: number
      /** Hyperlink URL */
      link?: string
      /** Tooltip text (used together with link) */
      tooltip?: string
      /** Rich text array - overrides value when present */
      richText?: Array<{ text: string; font?: ExcelFont }>
      /** Merge: number of columns to span (merges rightward) */
      colSpan?: number
      /** Merge: number of rows to span (merges downward) */
      rowSpan?: number
    }

type ExcelColumnDef =
  | string
  | {
      header: string
      key?: string
      width?: number
      style?: { numFmt?: string; font?: ExcelFont; fill?: ExcelFill; alignment?: ExcelAlignment }
    }

type SpreadsheetSheetInput = {
  name: string
  columns?: ExcelColumnDef[]
  rows: ExcelCellInput[][]
  /** Freeze first N rows (default 0). Pass 1 to freeze the header row */
  freezeRows?: number
  /** Freeze first N columns (default 0) */
  freezeCols?: number
  /** Tab color ARGB hex e.g. 'FF2563EB' */
  tabColor?: string
  /** Show / hide gridlines */
  showGridLines?: boolean
}

type CreateSpreadsheetInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  /**
   * Prefer structured sheets for precise styling. CSV/TSV/Markdown table text is accepted for
   * large tabular outputs and normalized into a single worksheet.
   */
  sheets?: SpreadsheetSheetInput[] | string
  /** CSV/TSV/Markdown table alternative to sheets. */
  content?: string
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// PDF types
// ─────────────────────────────────────────────

type ConvertPdfToWordInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  title?: string
  author?: string
  maxPages?: number
  overwrite?: boolean
}

type ConvertWordToPdfInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  overwrite?: boolean
}

type PdfTextStampInput = {
  text: string
  page?: number
  allPages?: boolean
  x?: number
  y?: number
  size?: number
  color?: string
  opacity?: number
}

type PdfMetadataInput = {
  title?: string
  author?: string
  subject?: string
  keywords?: string[]
}

type EditPdfDocumentInput = {
  cwd?: string
  inputPath: string
  outputPath: string
  overwrite?: boolean
  pageSelection?: number[]
  removePages?: number[]
  rotatePages?: Array<{ page: number; degrees: 90 | 180 | 270 }>
  textStamps?: PdfTextStampInput[]
  metadata?: PdfMetadataInput
}

type LatexCompiler = 'auto' | 'tectonic' | 'latexmk' | 'xelatex' | 'pdflatex'

type CreateLatexPdfInput = {
  cwd?: string
  outputPath: string
  sourcePath?: string
  latexSource: string
  compiler?: LatexCompiler
  runs?: number
  overwrite?: boolean
}

// ─────────────────────────────────────────────
// Zod schemas (kept minimal — complex nested objects use z.any() + passthrough)
// ─────────────────────────────────────────────

const outputPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输出文件路径，支持相对当前工作区的路径；无扩展名时会自动补齐')

const wordTextRunSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  underline: z.boolean().optional(),
  strike: z.boolean().optional(),
  color: z.string().optional(),
  highlight: z.string().optional(),
  fontSize: z.number().optional(),
  font: z.string().optional(),
  superScript: z.boolean().optional(),
  subScript: z.boolean().optional(),
  link: z.string().optional(),
  break: z.number().optional(),
})

const wordTableCellSchema = z.object({
  text: z.string().optional(),
  runs: z.array(wordTextRunSchema).optional(),
  bold: z.boolean().optional(),
  color: z.string().optional(),
  bgColor: z.string().optional(),
  align: z.enum(['left', 'center', 'right', 'justify']).optional(),
  verticalAlign: z.enum(['top', 'center', 'bottom']).optional(),
  columnSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
})

const wordBlockSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('heading'),
    text: z.string().min(1).max(500),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
    color: z.string().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
  }),
  z.object({
    kind: z.literal('paragraph'),
    text: z.string().max(20_000).optional(),
    runs: z.array(wordTextRunSchema).optional(),
    align: z.enum(['left', 'center', 'right', 'justify']).optional(),
    spaceBefore: z.number().optional(),
    spaceAfter: z.number().optional(),
    indent: z.number().optional(),
  }),
  z.object({
    kind: z.literal('bullets'),
    items: z
      .array(
        z.union([
          z.string().min(1).max(1000),
          z.object({
            text: z.string(),
            runs: z.array(wordTextRunSchema).optional(),
            level: z.number().int().min(0).max(8).optional(),
          }),
        ])
      )
      .min(1)
      .max(200),
  }),
  z.object({
    kind: z.literal('table'),
    rows: z.array(z.array(wordTableCellSchema).min(1).max(30)).min(1).max(500),
    header: z.boolean().optional(),
    headerBgColor: z.string().optional(),
    borderColor: z.string().optional(),
    widthPct: z.number().min(10).max(100).optional(),
  }),
  z.object({
    kind: z.literal('pageBreak'),
  }),
])

const wordBlocksInputSchema = z
  .union([
    z.array(wordBlockSchema).min(1).max(500),
    z
      .string()
      .min(1)
      .max(1_000_000)
      .describe('大段 Markdown 或纯文本内容；工具会自动转为 Word 段落/标题/列表。'),
  ])
  .describe('Word 内容块。可传结构化 blocks 数组，也可直接传大段 Markdown/纯文本字符串。')

const createWordDocumentSchema = z
  .object({
    cwd: z.string().optional(),
    outputPath: outputPathSchema,
    title: z.string().min(1).max(200).optional(),
    author: z.string().min(1).max(120).optional(),
    blocks: wordBlocksInputSchema.optional(),
    content: z
      .string()
      .min(1)
      .max(1_000_000)
      .optional()
      .describe('大段 Markdown 或纯文本内容；当不需要精细结构化 blocks 时使用。'),
    overwrite: z.boolean().optional(),
    /**
     * appendMode=true 时，若目标文件已存在则将 blocks/content 追加到现有文档末尾，
     * 而不是覆盖重建。用于将大型文档拆分为多次调用，规避 LLM 流截断问题。
     * 目标文件不存在时自动新建（等同于普通创建）。
     */
    appendMode: z.boolean().optional(),
  })
  .refine(
    (input) =>
      input.blocks !== undefined || (typeof input.content === 'string' && input.content.trim()),
    {
      path: ['blocks'],
      message: 'blocks 或 content 至少提供一个。',
    }
  )

// PPT: slides contain elements with free-form options objects
const pptTextPropsSchema = z.object({
  text: z.string(),
  options: z.record(z.string(), z.any()).optional(),
})

const pptElementSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('text'),
    value: z.union([z.string(), z.array(pptTextPropsSchema)]),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('table'),
    rows: z.array(z.array(z.any())).min(1),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('shape'),
    shape: z.string(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
  z.object({
    kind: z.literal('image'),
    data: z.string(),
    type: z.enum(['png', 'jpeg', 'gif', 'svg', 'bmp', 'webp']).optional(),
    x: z.number(),
    y: z.number(),
    w: z.number(),
    h: z.number(),
    options: z.record(z.string(), z.any()).optional(),
  }),
])

const presentationSlidesInputSchema = z
  .union([
    z
      .array(
        z.object({
          background: z.record(z.string(), z.any()).optional(),
          elements: z.array(pptElementSchema).max(200),
          notes: z.string().optional(),
        })
      )
      .min(1)
      .max(200),
    z
      .string()
      .min(1)
      .max(1_000_000)
      .describe('大段 Markdown 或纯文本内容；工具会自动转为简单标题/正文幻灯片。'),
  ])
  .describe('PPT 幻灯片。可传结构化 slides 数组，也可直接传大段 Markdown/纯文本字符串。')

const createPresentationSchema = z
  .object({
    cwd: z.string().optional(),
    outputPath: outputPathSchema,
    title: z.string().min(1).max(200).optional(),
    author: z.string().min(1).max(120).optional(),
    layout: z.enum(['LAYOUT_4x3', 'LAYOUT_16x9', 'LAYOUT_16x10', 'LAYOUT_WIDE']).optional(),
    rtlMode: z.boolean().optional(),
    theme: z.record(z.string(), z.any()).optional(),
    slides: presentationSlidesInputSchema.optional(),
    content: z
      .string()
      .min(1)
      .max(1_000_000)
      .optional()
      .describe('大段 Markdown 或纯文本内容；当不需要精细结构化 slides 时使用。'),
    overwrite: z.boolean().optional(),
  })
  .refine(
    (input) =>
      input.slides !== undefined || (typeof input.content === 'string' && input.content.trim()),
    {
      path: ['slides'],
      message: 'slides 或 content 至少提供一个。',
    }
  )

// Excel: cells can be primitives or rich objects
const excelFontSchema = z
  .object({
    name: z.string().optional(),
    size: z.number().optional(),
    bold: z.boolean().optional(),
    italic: z.boolean().optional(),
    underline: z.union([z.boolean(), z.string()]).optional(),
    strike: z.boolean().optional(),
    color: z.string().optional(),
  })
  .optional()

const excelFillSchema = z.record(z.string(), z.any()).optional()
const excelBorderSchema = z.record(z.string(), z.any()).optional()
const excelAlignmentSchema = z.record(z.string(), z.any()).optional()

const excelRichTextItemSchema = z.object({
  text: z.string(),
  font: excelFontSchema,
})

const excelCellObjectSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  dateValue: z.string().datetime().optional(),
  formula: z.string().optional(),
  numFmt: z.string().optional(),
  font: excelFontSchema,
  fill: excelFillSchema,
  border: excelBorderSchema,
  alignment: excelAlignmentSchema,
  rowHeight: z.number().optional(),
  link: z.string().optional(),
  tooltip: z.string().optional(),
  richText: z.array(excelRichTextItemSchema).optional(),
  colSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
})

const excelCellSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  excelCellObjectSchema,
])

const excelColumnDefSchema = z.union([
  z.string(),
  z.object({
    header: z.string(),
    key: z.string().optional(),
    width: z.number().optional(),
    style: z.record(z.string(), z.any()).optional(),
  }),
])

const spreadsheetSheetArraySchema = z
  .array(
    z.object({
      name: z.string().min(1).max(31),
      columns: z.array(excelColumnDefSchema).optional(),
      rows: z.array(z.array(excelCellSchema).max(1000)).min(1).max(100_000),
      freezeRows: z.number().int().min(0).optional(),
      freezeCols: z.number().int().min(0).optional(),
      tabColor: z.string().optional(),
      showGridLines: z.boolean().optional(),
    })
  )
  .min(1)
  .max(100)

const spreadsheetSheetsInputSchema = z
  .union([
    spreadsheetSheetArraySchema,
    z
      .string()
      .min(1)
      .max(1_000_000)
      .describe('CSV、TSV 或 Markdown 表格内容；工具会自动转为单个工作表。'),
  ])
  .describe('Excel 工作表。可传结构化 sheets 数组，也可直接传 CSV/TSV/Markdown 表格字符串。')

const createSpreadsheetSchema = z
  .object({
    cwd: z.string().optional(),
    outputPath: outputPathSchema,
    title: z.string().min(1).max(200).optional(),
    author: z.string().min(1).max(120).optional(),
    sheets: spreadsheetSheetsInputSchema.optional(),
    content: z
      .string()
      .min(1)
      .max(1_000_000)
      .optional()
      .describe('CSV、TSV 或 Markdown 表格内容；当不需要精细结构化 sheets 时使用。'),
    overwrite: z.boolean().optional(),
  })
  .refine(
    (input) =>
      input.sheets !== undefined || (typeof input.content === 'string' && input.content.trim()),
    {
      path: ['sheets'],
      message: 'sheets 或 content 至少提供一个。',
    }
  )

const inputPdfPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输入 PDF 文件路径，支持相对当前工作区的路径')

const convertPdfToWordSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  maxPages: z.number().int().min(1).max(500).optional(),
  overwrite: z.boolean().optional(),
})

const inputWordPathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('输入 Word 文件路径，支持 .docx 或 .doc，路径可相对当前工作区')

const convertWordToPdfSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputWordPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
})

const pdfTextStampSchema = z.object({
  text: z.string().min(1).max(2000),
  page: z.number().int().positive().optional(),
  allPages: z.boolean().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  size: z.number().min(4).max(96).optional(),
  color: z.string().optional(),
  opacity: z.number().min(0).max(1).optional(),
})

const editPdfDocumentSchema = z.object({
  cwd: z.string().optional(),
  inputPath: inputPdfPathSchema,
  outputPath: outputPathSchema,
  overwrite: z.boolean().optional(),
  pageSelection: z.array(z.number().int().positive()).min(1).max(1000).optional(),
  removePages: z.array(z.number().int().positive()).max(1000).optional(),
  rotatePages: z
    .array(
      z.object({
        page: z.number().int().positive(),
        degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]),
      })
    )
    .max(1000)
    .optional(),
  textStamps: z.array(pdfTextStampSchema).max(500).optional(),
  metadata: z
    .object({
      title: z.string().min(1).max(200).optional(),
      author: z.string().min(1).max(120).optional(),
      subject: z.string().min(1).max(300).optional(),
      keywords: z.array(z.string().min(1).max(80)).max(30).optional(),
    })
    .optional(),
})

const latexSourcePathSchema = z
  .string()
  .min(1)
  .max(1200)
  .describe('可选的 .tex 源文件输出路径；省略时与 PDF 同名写在同目录')

const createLatexPdfSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  sourcePath: latexSourcePathSchema.optional(),
  latexSource: z
    .string()
    .min(1)
    .max(1_000_000)
    .describe('完整 LaTeX 源码，工具会写入 .tex 并编译为 PDF'),
  compiler: z.enum(['auto', 'tectonic', 'latexmk', 'xelatex', 'pdflatex']).optional(),
  runs: z
    .number()
    .int()
    .min(1)
    .max(3)
    .optional()
    .describe('xelatex/pdflatex 编译轮数；默认 2，latexmk/tectonic 会忽略该值'),
  overwrite: z.boolean().optional(),
})

// ─────────────────────────────────────────────
// Shared helpers
// ─────────────────────────────────────────────

function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

async function runWithDirectory<T>(
  ctx: OfficeToolContext,
  cwd: string | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!cwd) return action()
  return ctx.workspace.runInDirectory(cwd, action)
}

function normalizeExtensionPath(rootPath: string, outputPath: string, extension: string): string {
  const trimmedPath = outputPath.trim()
  if (!trimmedPath) throw new AppError('VALIDATION', '输出路径不能为空。')

  const basePath = isAbsolute(trimmedPath) ? resolve(trimmedPath) : resolve(rootPath, trimmedPath)
  const currentExtension = extname(basePath).toLowerCase()

  if (currentExtension && currentExtension !== extension) {
    throw new AppError('VALIDATION', `输出文件扩展名必须是 ${extension}。`)
  }

  const resolvedPath = currentExtension ? basePath : `${basePath}${extension}`
  assertOfficePathInsideWorkspace(rootPath, resolvedPath, outputPath)

  return resolvedPath
}

function assertOfficePathInsideWorkspace(
  rootPath: string,
  resolvedPath: string,
  originalPath: string
): void {
  const relativePath = getRelativePathInsideRoot(rootPath, resolvedPath)
  if (!relativePath) {
    throw new AppError('PERMISSION', `路径超出工作区范围：${originalPath}`)
  }

  const segments = relativePath.split(sep).filter(Boolean)
  if (
    segments.some((s) => isInternalWorkspaceEntryName(s) || isInternalWorkspaceDirectoryName(s))
  ) {
    throw new AppError('PERMISSION', `路径属于内部保留工作区，模型不可访问：${originalPath}`)
  }
}

async function prepareOfficeOutputPath(
  ctx: OfficeToolContext,
  outputPath: string,
  extension: string,
  overwrite?: boolean
): Promise<{ path: string; created: boolean }> {
  const resolvedPath = normalizeExtensionPath(ctx.workspace.getRootPath(), outputPath, extension)
  const existing = await getFileStats(resolvedPath)
  if (existing && !existing.isFile()) {
    throw new AppError('VALIDATION', `目标路径不是文件：${outputPath}`)
  }
  if (existing && overwrite !== true) {
    throw new AppError(
      'VALIDATION',
      `文件已存在，覆盖写入需要显式设置 overwrite=true：${outputPath}`
    )
  }
  await mkdir(dirname(resolvedPath), { recursive: true })
  return { path: resolvedPath, created: !existing }
}

async function resolveOfficeInputPathWithExtensions(
  ctx: OfficeToolContext,
  inputPath: string,
  extensions: string[]
): Promise<string> {
  const trimmedPath = inputPath.trim()
  if (!trimmedPath) throw new AppError('VALIDATION', '输入路径不能为空。')

  const resolvedPath = isAbsolute(trimmedPath)
    ? resolve(trimmedPath)
    : resolve(ctx.workspace.getRootPath(), trimmedPath)
  const currentExtension = extname(resolvedPath).toLowerCase()
  if (!extensions.includes(currentExtension)) {
    throw new AppError('VALIDATION', `输入文件扩展名必须是 ${extensions.join(' 或 ')}。`)
  }

  assertOfficePathInsideWorkspace(ctx.workspace.getRootPath(), resolvedPath, inputPath)
  const existing = await getFileStats(resolvedPath)

  if (!existing?.isFile()) {
    throw new AppError('VALIDATION', `输入文件不存在或不是文件：${inputPath}`)
  }

  return resolvedPath
}

async function resolveOfficeInputPath(
  ctx: OfficeToolContext,
  inputPath: string,
  extension: string
): Promise<string> {
  return resolveOfficeInputPathWithExtensions(ctx, inputPath, [extension])
}

async function getFileStats(path: string): Promise<Awaited<ReturnType<typeof stat>> | null> {
  try {
    return await stat(path)
  } catch (error) {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: string }).code === 'ENOENT'
    ) {
      return null
    }
    throw error
  }
}

async function writeOfficeBuffer(
  prepared: { path: string; created: boolean },
  data: Buffer | Uint8Array,
  kind: OfficeOutput['kind']
): Promise<OfficeOutput> {
  await writeFile(prepared.path, data)
  const fileStats = await stat(prepared.path)
  return {
    path: prepared.path,
    bytes: fileStats.size,
    created: prepared.created,
    changed: true,
    kind,
  }
}

async function copyOfficeOutput(
  prepared: { path: string; created: boolean },
  sourcePath: string,
  kind: OfficeOutput['kind']
): Promise<OfficeOutput> {
  await copyFile(sourcePath, prepared.path)
  const fileStats = await stat(prepared.path)
  return {
    path: prepared.path,
    bytes: fileStats.size,
    created: prepared.created,
    changed: true,
    kind,
  }
}

function quoteShellArg(value: string): string {
  return platformCompatibility.quoteShellArg(value)
}

function commandExecutable(command: SystemEnvironmentCommandAvailability): string {
  return command.path ? quoteShellArg(command.path) : command.name
}

async function findAvailableCommand(
  ctx: OfficeToolContext,
  commands: string[]
): Promise<SystemEnvironmentCommandAvailability | null> {
  const inspection = await ctx.system.inspectEnvironment(commands)
  const byName = new Map(inspection.commands.map((command) => [command.name, command]))

  for (const commandName of commands) {
    const command = byName.get(commandName)
    if (command?.available) {
      return command
    }
  }

  return null
}

function buildMissingSystemToolResult(input: {
  ctx: OfficeToolContext
  command: string
  reason: string
  message: string
  alternatives?: SystemToolInstallAlternative[]
}): {
  changed: false
  skipped: true
  missingCommand: string
  message: string
  systemToolSuggestion: SystemToolInstallSuggestion | null
} {
  const suggestion = input.ctx.system.createSystemToolInstallSuggestion({
    command: input.command,
    reason: input.reason,
    scope: input.ctx.hasWorkspaceRoot() ? 'workspace' : 'system',
  })

  return {
    changed: false,
    skipped: true,
    missingCommand: input.command,
    message: input.message,
    systemToolSuggestion: suggestion ? { ...suggestion, alternatives: input.alternatives } : null,
  }
}

function createBrowserOnlineAlternative(input: {
  zhDescription: string
  enDescription: string
  zhDraft: string
  enDraft: string
}): SystemToolInstallAlternative {
  return {
    id: 'browser-online',
    label: {
      'zh-CN': '用浏览器线上处理',
      'en-US': 'Use browser online',
    },
    description: {
      'zh-CN': input.zhDescription,
      'en-US': input.enDescription,
    },
    draft: {
      'zh-CN': input.zhDraft,
      'en-US': input.enDraft,
    },
  }
}

async function findGeneratedPdf(tempDir: string, expectedName: string): Promise<string | null> {
  const expectedPath = join(tempDir, expectedName)
  const expectedStats = await getFileStats(expectedPath)
  if (expectedStats?.isFile()) {
    return expectedPath
  }

  const entries = await readdir(tempDir).catch(() => [])
  const pdfEntry = entries.find((entry) => extname(entry).toLowerCase() === '.pdf')
  return pdfEntry ? join(tempDir, pdfEntry) : null
}

function parsePdfColor(input?: string): RGB {
  const hex = (input ?? 'DC2626').replace(/^#/, '').trim()
  const normalized = /^[0-9a-fA-F]{6}$/.test(hex) ? hex : 'DC2626'
  return rgb(
    Number.parseInt(normalized.slice(0, 2), 16) / 255,
    Number.parseInt(normalized.slice(2, 4), 16) / 255,
    Number.parseInt(normalized.slice(4, 6), 16) / 255
  )
}

function resolvePdfPageNumbers(
  pageCount: number,
  selection?: number[],
  removePages?: number[]
): number[] {
  const removed = new Set(removePages ?? [])
  const rawPages = selection?.length
    ? selection
    : Array.from({ length: pageCount }, (_, index) => index + 1)
  const pages = rawPages.filter((page) => page >= 1 && page <= pageCount && !removed.has(page))

  if (!pages.length) {
    throw new AppError('VALIDATION', 'PDF 处理后没有剩余页面。')
  }

  return pages
}

function getPdfjsStandardFontDataUrl(): string | undefined {
  try {
    const packageJsonPath = requireFromOfficeTools.resolve('pdfjs-dist/package.json')
    return `${dirname(packageJsonPath).replaceAll('\\', '/')}/standard_fonts/`
  } catch {
    return undefined
  }
}

async function extractPdfTextPages(
  path: string,
  maxPages?: number
): Promise<Array<{ page: number; text: string }>> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const bytes = new Uint8Array(await readFile(path))
  const loadingTask = pdfjs.getDocument({
    data: bytes,
    useWorkerFetch: false,
    isEvalSupported: false,
    standardFontDataUrl: getPdfjsStandardFontDataUrl(),
  })
  const document = await loadingTask.promise
  const pageLimit = Math.min(document.numPages, maxPages ?? document.numPages)
  const pages: Array<{ page: number; text: string }> = []

  try {
    for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
      const page = await document.getPage(pageNumber)
      const content = await page.getTextContent()
      const text = content.items
        .map((item) => ('str' in item ? item.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()

      pages.push({ page: pageNumber, text })
    }
  } finally {
    await document.destroy()
  }

  return pages
}

function buildWordBlocksFromPdfPages(pages: Array<{ page: number; text: string }>): WordBlock[] {
  return pages.flatMap((page) => [
    { kind: 'heading', text: `Page ${page.page}`, level: 2 },
    {
      kind: 'paragraph',
      text: page.text || '(No extractable text on this page.)',
      spaceAfter: 180,
    },
  ])
}

// ─────────────────────────────────────────────
// Word helpers
// ─────────────────────────────────────────────

const WordPlainParagraphMaxChars = 12_000
const WordDocumentXmlPath = 'word/document.xml'
const WordDocumentRelsPath = 'word/_rels/document.xml.rels'
const WordRelationshipElementRegex =
  /<Relationship\b[^>]*\bId="([^"]+)"[^>]*(?:\/>|>[\s\S]*?<\/Relationship>)/g
const WordRelationshipIdRegex = /\bId="([^"]+)"/g

function normalizeWordBlocks(input: CreateWordDocumentInput): WordBlock[] {
  if (Array.isArray(input.blocks)) {
    return input.blocks
  }

  const content = typeof input.blocks === 'string' ? input.blocks : input.content
  if (typeof content !== 'string') {
    return []
  }

  return parseWordContentToBlocks(content)
}

function parseWordContentToBlocks(content: string): WordBlock[] {
  const blocks: WordBlock[] = []
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  let paragraphLines: string[] = []
  let bulletItems: Array<{ text: string; level?: number }> = []

  const flushParagraph = (): void => {
    const text = paragraphLines.join('\n').trim()
    paragraphLines = []
    if (!text) return

    for (const chunk of splitLongWordText(text, WordPlainParagraphMaxChars)) {
      blocks.push({
        kind: 'paragraph',
        text: chunk,
        align: 'justify',
        spaceAfter: 160,
      })
    }
  }

  const flushBullets = (): void => {
    if (!bulletItems.length) return
    blocks.push({ kind: 'bullets', items: bulletItems })
    bulletItems = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()

    if (!trimmed) {
      flushParagraph()
      flushBullets()
      continue
    }

    const table = parseMarkdownTableAt(lines, index)
    if (table) {
      flushParagraph()
      flushBullets()
      blocks.push(table.block)
      index = table.nextIndex - 1
      continue
    }

    const heading = parseWordContentHeading(trimmed)
    if (heading) {
      flushParagraph()
      flushBullets()
      blocks.push(heading)
      continue
    }

    const bullet = parseWordBulletLine(line)
    if (bullet) {
      flushParagraph()
      bulletItems.push(bullet)
      continue
    }

    flushBullets()
    paragraphLines.push(trimmed)
  }

  flushParagraph()
  flushBullets()

  return blocks
}

function splitLongWordText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text]

  const chunks: string[] = []
  let remaining = text
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars)
    const breakAt = Math.max(
      window.lastIndexOf('\n'),
      window.lastIndexOf('。'),
      window.lastIndexOf('！'),
      window.lastIndexOf('？'),
      window.lastIndexOf(';'),
      window.lastIndexOf('；'),
      window.lastIndexOf('. ')
    )
    const chunkEnd = breakAt > Math.floor(maxChars * 0.6) ? breakAt + 1 : maxChars
    chunks.push(remaining.slice(0, chunkEnd).trim())
    remaining = remaining.slice(chunkEnd).trim()
  }

  if (remaining) chunks.push(remaining)
  return chunks
}

function parseWordContentHeading(trimmed: string): Extract<WordBlock, { kind: 'heading' }> | null {
  const markdown = trimmed.match(/^(#{1,3})\s+(.+)$/)
  if (markdown?.[2]) {
    return {
      kind: 'heading',
      text: markdown[2].trim(),
      level: Math.min(markdown[1]?.length ?? 1, 3) as 1 | 2 | 3,
    }
  }

  if (trimmed.length > 500) {
    return null
  }

  const chineseChapter = trimmed.match(
    /^(第[一二三四五六七八九十百千万\d]+[章节篇])(?:[\s、.．:：-]+(.+))?$/
  )
  if (chineseChapter?.[1]) {
    return {
      kind: 'heading',
      text: `${chineseChapter[1]}${chineseChapter[2] ? ` ${chineseChapter[2].trim()}` : ''}`,
      level: 1,
    }
  }

  const numberedHeading = trimmed.match(/^(\d+(?:\.\d+){0,2})[.．、]?\s+(.+)$/)
  if (numberedHeading?.[1] && numberedHeading[2]) {
    const depth = numberedHeading[1].split('.').length
    return {
      kind: 'heading',
      text: `${numberedHeading[1]} ${numberedHeading[2].trim()}`,
      level: Math.min(depth, 3) as 1 | 2 | 3,
    }
  }

  if (
    /^(摘要|关键词|目录|引言|结论|参考文献|致谢|附录|Abstract|ABSTRACT|Keywords)$/u.test(trimmed)
  ) {
    return { kind: 'heading', text: trimmed, level: 1 }
  }

  return null
}

function parseWordBulletLine(trimmed: string): { text: string; level?: number } | null {
  const match = trimmed.match(/^(\s*)([-*•])\s+(.+)$/)
  if (!match?.[3]) return null
  const indent = match[1]?.length ?? 0
  return { text: match[3].trim(), level: Math.min(Math.floor(indent / 2), 8) }
}

function parseMarkdownTableAt(
  lines: string[],
  index: number
): { block: Extract<WordBlock, { kind: 'table' }>; nextIndex: number } | null {
  const firstRow = parseMarkdownTableRow(lines[index] ?? '')
  const separatorLine = lines[index + 1]?.trim() ?? ''
  if (!firstRow || !isMarkdownTableSeparator(separatorLine)) {
    return null
  }

  const rows = [firstRow]
  let nextIndex = index + 2

  while (nextIndex < lines.length) {
    const line = lines[nextIndex]?.trim() ?? ''
    if (!line) break
    if (isMarkdownTableSeparator(line)) {
      nextIndex += 1
      continue
    }
    const row = parseMarkdownTableRow(line)
    if (!row) break
    rows.push(row)
    nextIndex += 1
  }

  if (rows.length < 2) return null

  const width = Math.min(Math.max(...rows.map((row) => row.length)), 30)
  return {
    block: {
      kind: 'table',
      header: true,
      widthPct: 100,
      rows: rows.slice(0, 500).map((row) =>
        Array.from({ length: width }, (_, columnIndex) => ({
          text: row[columnIndex] ?? '',
        }))
      ),
    },
    nextIndex,
  }
}

function parseMarkdownTableRow(line: string): string[] | null {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return null

  let cells = trimmed.split('|')
  if (trimmed.startsWith('|')) cells = cells.slice(1)
  if (trimmed.endsWith('|')) cells = cells.slice(0, -1)

  const normalizedCells = cells.map((cell) => cell.trim())
  return normalizedCells.length >= 2 ? normalizedCells : null
}

function isMarkdownTableSeparator(line: string): boolean {
  const row = parseMarkdownTableRow(line)
  return !!row?.length && row.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

function buildTextRun(run: WordTextRun): TextRun | ExternalHyperlink {
  const opts: IRunOptions = {
    text: run.text,
    bold: run.bold,
    italics: run.italic,
    strike: run.strike,
    color: run.color,
    highlight: run.highlight,
    size: run.fontSize,
    font: run.font ? { name: run.font } : undefined,
    superScript: run.superScript,
    subScript: run.subScript,
    break: run.break,
  }
  const runOpts: IRunOptions = run.underline
    ? { ...opts, underline: { type: UnderlineType.SINGLE } }
    : opts
  if (run.link) {
    return new ExternalHyperlink({
      link: run.link,
      children: [new TextRun({ ...runOpts, style: 'Hyperlink' })],
    })
  }
  return new TextRun(runOpts)
}

function buildParagraphChildren(
  text?: string,
  runs?: WordTextRun[]
): Array<TextRun | ExternalHyperlink> {
  if (runs?.length) return runs.map(buildTextRun)
  if (text) return [new TextRun({ text })]
  return [new TextRun({ text: '' })]
}

function alignToDocx(
  align?: string
): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  if (!align) return undefined
  const map: Record<string, (typeof AlignmentType)[keyof typeof AlignmentType]> = {
    left: AlignmentType.LEFT,
    center: AlignmentType.CENTER,
    right: AlignmentType.RIGHT,
    justify: AlignmentType.BOTH,
  }
  return map[align]
}

function buildWordTableCell(
  cell: WordTableCellInput,
  isHeader: boolean,
  headerBgColor?: string
): TableCell {
  const cellOpts: ITableCellOptions = {
    children: [
      new Paragraph({
        alignment: alignToDocx(cell.align),
        children: cell.runs?.length
          ? cell.runs.map(buildTextRun)
          : [
              new TextRun({
                text: cell.text ?? '',
                bold: cell.bold ?? isHeader,
                color: cell.color,
              }),
            ],
      }),
    ],
    columnSpan: cell.columnSpan,
    rowSpan: cell.rowSpan,
    verticalAlign:
      cell.verticalAlign === 'top'
        ? VerticalAlign.TOP
        : cell.verticalAlign === 'bottom'
          ? VerticalAlign.BOTTOM
          : cell.verticalAlign === 'center'
            ? VerticalAlign.CENTER
            : undefined,
  }

  const bg = cell.bgColor ?? (isHeader ? headerBgColor : undefined)

  return new TableCell({
    ...cellOpts,
    ...(bg ? { shading: { type: ShadingType.SOLID, fill: bg, color: bg } } : {}),
  })
}

function buildWordTable(block: Extract<WordBlock, { kind: 'table' }>): Table {
  return new Table({
    width: { size: block.widthPct ?? 100, type: WidthType.PERCENTAGE },
    rows: block.rows.map(
      (row, rowIndex) =>
        new TableRow({
          children: row.map((cell) =>
            buildWordTableCell(cell, block.header === true && rowIndex === 0, block.headerBgColor)
          ),
        })
    ),
  })
}

function buildWordChildren(input: Pick<CreateWordDocumentInput, 'title' | 'blocks'>): FileChild[] {
  const children: FileChild[] = []
  const blocks = Array.isArray(input.blocks) ? input.blocks : []

  if (input.title) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        heading: HeadingLevel.TITLE,
        spacing: { after: 320 },
        children: [new TextRun({ text: input.title, bold: true, size: 36 })],
      })
    )
  }

  for (const block of blocks) {
    switch (block.kind) {
      case 'heading': {
        const paraOpts: IParagraphOptions = {
          text: block.color ? undefined : block.text,
          heading:
            block.level === 3
              ? HeadingLevel.HEADING_3
              : block.level === 2
                ? HeadingLevel.HEADING_2
                : HeadingLevel.HEADING_1,
          alignment: alignToDocx(block.align),
          spacing: { before: 120, after: 160 },
        }
        if (block.color) {
          children.push(
            new Paragraph({
              heading:
                block.level === 3
                  ? HeadingLevel.HEADING_3
                  : block.level === 2
                    ? HeadingLevel.HEADING_2
                    : HeadingLevel.HEADING_1,
              alignment: alignToDocx(block.align),
              spacing: { before: 120, after: 160 },
              children: [new TextRun({ text: block.text, color: block.color, bold: true })],
            })
          )
        } else {
          children.push(new Paragraph(paraOpts))
        }
        break
      }

      case 'paragraph': {
        // Split on newlines — each line becomes its own Paragraph
        if (!block.runs?.length && block.text) {
          const lines = block.text.split(/\r?\n/)
          for (const line of lines) {
            children.push(
              new Paragraph({
                alignment: alignToDocx(block.align),
                spacing: {
                  before: block.spaceBefore,
                  after: block.spaceAfter ?? 160,
                },
                indent: block.indent ? { left: block.indent } : undefined,
                children: [new TextRun({ text: line })],
              })
            )
          }
        } else {
          children.push(
            new Paragraph({
              alignment: alignToDocx(block.align),
              spacing: {
                before: block.spaceBefore,
                after: block.spaceAfter ?? 160,
              },
              indent: block.indent ? { left: block.indent } : undefined,
              children: buildParagraphChildren(block.text, block.runs),
            })
          )
        }
        break
      }

      case 'bullets': {
        for (const item of block.items) {
          if (typeof item === 'string') {
            children.push(
              new Paragraph({
                text: item,
                bullet: { level: 0 },
                spacing: { after: 80 },
              })
            )
          } else {
            children.push(
              new Paragraph({
                bullet: { level: item.level ?? 0 },
                spacing: { after: 80 },
                children: item.runs?.length
                  ? item.runs.map(buildTextRun)
                  : [new TextRun({ text: item.text })],
              })
            )
          }
        }
        break
      }

      case 'table':
        children.push(buildWordTable(block))
        break

      case 'pageBreak':
        children.push(new Paragraph({ pageBreakBefore: true, text: '' }))
        break
    }
  }

  return children
}

async function prepareWordDocumentOutputPath(
  ctx: OfficeToolContext,
  input: Pick<CreateWordDocumentInput, 'outputPath' | 'overwrite' | 'appendMode'>
): Promise<{ path: string; created: boolean; append: boolean }> {
  const resolvedPath = normalizeExtensionPath(
    ctx.workspace.getRootPath(),
    input.outputPath,
    '.docx'
  )
  const existing = await getFileStats(resolvedPath)
  if (existing && !existing.isFile()) {
    throw new AppError('VALIDATION', `目标路径不是文件：${input.outputPath}`)
  }

  await mkdir(dirname(resolvedPath), { recursive: true })

  if (input.appendMode === true && existing) {
    return { path: resolvedPath, created: false, append: true }
  }

  if (existing && input.overwrite !== true) {
    throw new AppError(
      'VALIDATION',
      `文件已存在，覆盖写入需要显式设置 overwrite=true：${input.outputPath}`
    )
  }

  return { path: resolvedPath, created: !existing, append: false }
}

async function appendWordDocumentBuffer(
  prepared: { path: string; created: boolean },
  fragmentBuffer: Buffer
): Promise<OfficeOutput> {
  const existingZip = await JSZip.loadAsync(await readFile(prepared.path))
  const fragmentZip = await JSZip.loadAsync(fragmentBuffer)
  const existingDocumentFile = existingZip.file(WordDocumentXmlPath)
  const fragmentDocumentFile = fragmentZip.file(WordDocumentXmlPath)

  if (!existingDocumentFile || !fragmentDocumentFile) {
    throw new AppError('VALIDATION', '目标 Word 文档缺少 word/document.xml，无法追加内容。')
  }

  const existingDocumentXml = await existingDocumentFile.async('string')
  const fragmentDocumentXml = await fragmentDocumentFile.async('string')
  let fragmentChildrenXml = extractWordBodyChildrenXml(fragmentDocumentXml).trim()
  if (!fragmentChildrenXml) {
    throw new AppError('VALIDATION', '追加内容为空，未写入 Word 文档。')
  }

  const existingRelsFile = existingZip.file(WordDocumentRelsPath)
  const fragmentRelsFile = fragmentZip.file(WordDocumentRelsPath)
  const existingRelsXml = existingRelsFile
    ? await existingRelsFile.async('string')
    : createEmptyWordDocumentRelsXml()
  const fragmentRelsXml = fragmentRelsFile ? await fragmentRelsFile.async('string') : null
  const mergedRels = mergeWordDocumentRelationships(
    existingRelsXml,
    fragmentRelsXml,
    fragmentChildrenXml
  )
  fragmentChildrenXml = mergedRels.fragmentChildrenXml

  existingZip.file(
    WordDocumentXmlPath,
    insertWordBodyChildrenXml(existingDocumentXml, fragmentChildrenXml)
  )
  existingZip.file(WordDocumentRelsPath, mergedRels.relationshipsXml)

  const mergedBuffer = await existingZip.generateAsync({ type: 'nodebuffer' })
  return writeOfficeBuffer(prepared, mergedBuffer, 'docx')
}

function extractWordBodyChildrenXml(documentXml: string): string {
  const body = findWordBodyRange(documentXml)
  const bodyInner = documentXml.slice(body.openEnd, body.closeStart)
  const sectPr = findWordSectPrRange(bodyInner)
  if (!sectPr) return bodyInner
  return `${bodyInner.slice(0, sectPr.start)}${bodyInner.slice(sectPr.end)}`
}

function insertWordBodyChildrenXml(documentXml: string, childrenXml: string): string {
  const body = findWordBodyRange(documentXml)
  const bodyInner = documentXml.slice(body.openEnd, body.closeStart)
  const sectPr = findWordSectPrRange(bodyInner)
  const insertOffset = body.openEnd + (sectPr?.start ?? bodyInner.length)
  return `${documentXml.slice(0, insertOffset)}${childrenXml}${documentXml.slice(insertOffset)}`
}

function findWordBodyRange(documentXml: string): { openEnd: number; closeStart: number } {
  const bodyOpen = /<w:body(?:\s[^>]*)?>/.exec(documentXml)
  const bodyCloseStart = documentXml.lastIndexOf('</w:body>')
  if (!bodyOpen || bodyOpen.index < 0 || bodyCloseStart < 0) {
    throw new AppError('VALIDATION', 'Word 文档 XML 缺少 w:body，无法追加内容。')
  }

  return {
    openEnd: bodyOpen.index + bodyOpen[0].length,
    closeStart: bodyCloseStart,
  }
}

function findWordSectPrRange(bodyInnerXml: string): { start: number; end: number } | null {
  const start = bodyInnerXml.lastIndexOf('<w:sectPr')
  if (start < 0) return null

  const openEnd = bodyInnerXml.indexOf('>', start)
  if (openEnd < 0) {
    throw new AppError('VALIDATION', 'Word 文档 XML 中 w:sectPr 结构不完整。')
  }

  if (bodyInnerXml[openEnd - 1] === '/') {
    return { start, end: openEnd + 1 }
  }

  const closeTag = '</w:sectPr>'
  const closeStart = bodyInnerXml.indexOf(closeTag, openEnd)
  if (closeStart < 0) {
    throw new AppError('VALIDATION', 'Word 文档 XML 中 w:sectPr 缺少结束标签。')
  }

  return { start, end: closeStart + closeTag.length }
}

function mergeWordDocumentRelationships(
  existingRelsXml: string,
  fragmentRelsXml: string | null,
  fragmentChildrenXml: string
): { relationshipsXml: string; fragmentChildrenXml: string } {
  if (!fragmentRelsXml) {
    return { relationshipsXml: existingRelsXml, fragmentChildrenXml }
  }

  const existingIds = collectWordRelationshipIds(existingRelsXml)
  const additions: string[] = []
  let remappedChildrenXml = fragmentChildrenXml

  for (const match of fragmentRelsXml.matchAll(WordRelationshipElementRegex)) {
    const oldId = match[1]
    const relationshipXml = match[0]
    if (!oldId || !wordChildrenReferenceRelationship(remappedChildrenXml, oldId)) {
      continue
    }

    const newId = createUniqueWordRelationshipId(existingIds)
    additions.push(replaceWordRelationshipElementId(relationshipXml, oldId, newId))
    remappedChildrenXml = replaceWordChildRelationshipReferences(remappedChildrenXml, oldId, newId)
  }

  if (!additions.length) {
    return { relationshipsXml: existingRelsXml, fragmentChildrenXml: remappedChildrenXml }
  }

  const closeIndex = existingRelsXml.lastIndexOf('</Relationships>')
  if (closeIndex < 0) {
    throw new AppError('VALIDATION', 'Word 文档关系文件结构不完整，无法追加链接或媒体关系。')
  }

  return {
    relationshipsXml: `${existingRelsXml.slice(0, closeIndex)}${additions.join('')}${existingRelsXml.slice(closeIndex)}`,
    fragmentChildrenXml: remappedChildrenXml,
  }
}

function collectWordRelationshipIds(relsXml: string): Set<string> {
  const ids = new Set<string>()
  for (const match of relsXml.matchAll(WordRelationshipIdRegex)) {
    if (match[1]) ids.add(match[1])
  }
  return ids
}

function wordChildrenReferenceRelationship(childrenXml: string, relationshipId: string): boolean {
  const id = escapeRegExp(relationshipId)
  return new RegExp(`\\br:(?:id|embed|link)=["']${id}["']`).test(childrenXml)
}

function replaceWordRelationshipElementId(
  relationshipXml: string,
  oldId: string,
  newId: string
): string {
  return relationshipXml.replace(new RegExp(`\\bId="${escapeRegExp(oldId)}"`), `Id="${newId}"`)
}

function replaceWordChildRelationshipReferences(
  childrenXml: string,
  oldId: string,
  newId: string
): string {
  const id = escapeRegExp(oldId)
  return childrenXml.replace(
    new RegExp(`(\\br:(?:id|embed|link)=["'])${id}(["'])`, 'g'),
    `$1${newId}$2`
  )
}

function createUniqueWordRelationshipId(existingIds: Set<string>): string {
  let index = 1
  while (existingIds.has(`rIdAppend${index}`) || existingIds.has(`rId${index}`)) {
    index += 1
  }
  const id = `rIdAppend${index}`
  existingIds.add(id)
  return id
}

function createEmptyWordDocumentRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '</Relationships>',
  ].join('')
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const createWordDocument: VelaTool<CreateWordDocumentInput> = {
  description:
    '生成 .docx Word 文档。支持富文本 runs（颜色/字体/粗斜体/下划线/链接）、多级标题、项目符号、表格（含单元格样式/合并/背景色）、分页符。直接输出到当前工作区。',
  schema: createWordDocumentSchema as z.ZodType<CreateWordDocumentInput>,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const blocks = normalizeWordBlocks(input)
    if (!blocks.length) {
      throw new AppError(
        'VALIDATION',
        'create_word_document: blocks/content 为空或缺失。请传入结构化 blocks 数组，或传入 Markdown/纯文本字符串。'
      )
    }

    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 Word 文档',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareWordDocumentOutputPath(ctx, input)
      if (output.append) {
        const fragmentDocument = new Document({
          title: input.title,
          creator: input.author ?? 'VelarOS',
          sections: [{ children: buildWordChildren({ blocks }) }],
        })
        const fragmentBuffer = await Packer.toBuffer(fragmentDocument)
        return appendWordDocumentBuffer(output, fragmentBuffer)
      }

      const document = new Document({
        title: input.title,
        creator: input.author ?? 'VelarOS',
        sections: [{ children: buildWordChildren({ title: input.title, blocks }) }],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

// ─────────────────────────────────────────────
// PPT helpers
// ─────────────────────────────────────────────

const PresentationTextMaxCharsPerSlide = 2_800

function normalizePresentationSlides(input: CreatePresentationInput): PresentationSlideInput[] {
  if (Array.isArray(input.slides)) {
    return input.slides
  }

  const content = typeof input.slides === 'string' ? input.slides : input.content
  if (typeof content !== 'string') {
    return []
  }

  return parsePresentationContentToSlides(content, input.title)
}

function parsePresentationContentToSlides(
  content: string,
  deckTitle?: string
): PresentationSlideInput[] {
  const sections = splitPresentationContent(content).slice(0, 200)
  const slides = sections.map((section, index) =>
    buildPresentationSlideFromLines(section, index, deckTitle)
  )

  return slides.filter((slide) => slide.elements.length > 0)
}

function splitPresentationContent(content: string): string[][] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const sections: string[][] = []
  let current: string[] = []

  const flush = (): void => {
    if (current.some((line) => line.trim())) {
      sections.push(current)
    }
    current = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (/^-{3,}$/.test(trimmed)) {
      flush()
      continue
    }

    if (/^#\s+/.test(trimmed) && current.some((entry) => entry.trim())) {
      flush()
    }
    current.push(line)
  }

  flush()
  return sections
}

function buildPresentationSlideFromLines(
  lines: string[],
  index: number,
  deckTitle?: string
): PresentationSlideInput {
  let slideTitle = index === 0 ? deckTitle : undefined
  const bodyLines: string[] = []

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    const heading = line.match(/^#{1,6}\s+(.+)$/)
    if (heading?.[1]) {
      if (!slideTitle) {
        slideTitle = heading[1].trim()
      } else {
        bodyLines.push(heading[1].trim())
      }
      continue
    }

    const bullet = line.match(/^[-*•]\s+(.+)$/)
    bodyLines.push(bullet?.[1] ? `• ${bullet[1].trim()}` : line)
  }

  const title = (slideTitle || bodyLines.shift() || `Slide ${index + 1}`).slice(0, 120)
  const body = bodyLines.join('\n').slice(0, PresentationTextMaxCharsPerSlide)

  return {
    background: { color: 'F8FAFC' },
    elements: [
      {
        kind: 'text',
        value: title,
        x: 0.6,
        y: 0.35,
        w: 12.1,
        h: 0.65,
        options: {
          fontFace: 'Aptos Display',
          fontSize: 30,
          bold: true,
          color: '111827',
          breakLine: false,
          fit: 'shrink' as const,
        },
      },
      ...(body
        ? [
            {
              kind: 'text' as const,
              value: body,
              x: 0.75,
              y: 1.25,
              w: 11.85,
              h: 5.55,
              options: {
                fontFace: 'Aptos',
                fontSize: 18,
                color: '374151',
                valign: 'top' as const,
                fit: 'shrink' as const,
                breakLine: false,
              },
            },
          ]
        : []),
    ],
  }
}

function addSlideElements(slide: PptxGenJS.Slide, elements: PptElement[]): void {
  for (const el of elements) {
    switch (el.kind) {
      case 'text': {
        const textValue =
          typeof el.value === 'string'
            ? el.value
            : (el.value as PptTextProps[]).map((p) => ({ text: p.text, options: p.options ?? {} }))
        slide.addText(textValue as Parameters<typeof slide.addText>[0], {
          x: el.x,
          y: el.y,
          w: el.w,
          h: el.h,
          ...(el.options ?? {}),
        })
        break
      }
      case 'table':
        slide.addTable(el.rows as Parameters<typeof slide.addTable>[0], {
          x: el.x,
          y: el.y,
          w: el.w,
          h: el.h,
          ...(el.options ?? {}),
        })
        break
      case 'shape':
        slide.addShape(el.shape as Parameters<typeof slide.addShape>[0], {
          x: el.x,
          y: el.y,
          w: el.w,
          h: el.h,
          ...(el.options ?? {}),
        })
        break
      case 'image':
        slide.addImage({
          data: `data:image/${el.type ?? 'png'};base64,${el.data}`,
          x: el.x,
          y: el.y,
          w: el.w,
          h: el.h,
          ...(el.options ?? {}),
        })
        break
    }
  }
}

const createPresentation: VelaTool<CreatePresentationInput> = {
  description:
    '生成 .pptx PowerPoint 演示文稿。每张幻灯片通过 elements[] 自由放置 text/table/shape/image 元素，完整控制 x/y/w/h 坐标及所有样式属性（字体/颜色/填充/边框/对齐等）。支持自定义布局、主题字体、RTL 模式。',
  schema: createPresentationSchema as z.ZodType<CreatePresentationInput>,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const slides = normalizePresentationSlides(input)
    if (!slides.length) {
      throw new AppError(
        'VALIDATION',
        'create_presentation: slides/content 为空或缺失。请传入结构化 slides 数组，或传入 Markdown/纯文本字符串。'
      )
    }

    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 PowerPoint 演示文稿',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pptx', input.overwrite)
      const pptx = new PptxGenJS()
      pptx.layout = input.layout ?? 'LAYOUT_WIDE'
      pptx.author = input.author ?? 'VelarOS'
      pptx.company = 'VelarOS'
      pptx.title = input.title ?? output.path
      pptx.subject = input.title ?? 'Generated presentation'
      if (input.rtlMode !== undefined) pptx.rtlMode = input.rtlMode
      if (input.theme) pptx.theme = input.theme as PptxGenJS.ThemeProps

      for (const slideInput of slides) {
        const slide = pptx.addSlide()
        if (slideInput.background) {
          slide.background = slideInput.background as PptxGenJS.BackgroundProps
        }
        addSlideElements(slide, slideInput.elements)
        if (slideInput.notes) {
          slide.addNotes(slideInput.notes)
        }
      }

      await pptx.writeFile({ fileName: output.path })
      const fileStats = await stat(output.path)
      return {
        path: output.path,
        bytes: fileStats.size,
        created: output.created,
        changed: true,
        kind: 'pptx',
      } satisfies OfficeOutput
    })
  },
}

// ─────────────────────────────────────────────
// Excel helpers
// ─────────────────────────────────────────────

function normalizeSpreadsheetSheets(input: CreateSpreadsheetInput): SpreadsheetSheetInput[] {
  if (Array.isArray(input.sheets)) {
    return input.sheets
  }

  const content = typeof input.sheets === 'string' ? input.sheets : input.content
  if (typeof content !== 'string') {
    return []
  }

  const rows = parseSpreadsheetContentRows(content)
  if (!rows.length) {
    return []
  }

  return [
    {
      name: input.title ?? 'Sheet 1',
      rows,
      freezeRows: rows.length > 1 ? 1 : 0,
      showGridLines: true,
    },
  ]
}

function parseSpreadsheetContentRows(content: string): ExcelCellInput[][] {
  const trimmed = content.trim()
  if (!trimmed) return []

  const jsonRows = parseJsonSpreadsheetRows(trimmed)
  if (jsonRows) return jsonRows

  const markdownRows = parseMarkdownSpreadsheetRows(trimmed)
  if (markdownRows) return markdownRows

  const delimiter = trimmed.includes('\t') ? '\t' : ','
  return trimmed
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .slice(0, 100_000)
    .map((line) =>
      parseDelimitedSpreadsheetLine(line, delimiter).slice(0, 1000).map(coerceSpreadsheetTextCell)
    )
}

function parseJsonSpreadsheetRows(content: string): ExcelCellInput[][] | null {
  if (!/^[\[{]/.test(content)) return null

  try {
    const parsed = JSON.parse(content) as unknown
    const rows = Array.isArray(parsed)
      ? parsed
      : typeof parsed === 'object' && parsed !== null && 'rows' in parsed
        ? (parsed as { rows?: unknown }).rows
        : null
    if (!Array.isArray(rows)) return null

    return rows
      .slice(0, 100_000)
      .map((row) => {
        const cells = Array.isArray(row) ? row : [row]
        return cells.slice(0, 1000).map(coerceSpreadsheetUnknownCell)
      })
      .filter((row) => row.length > 0)
  } catch {
    return null
  }
}

function parseMarkdownSpreadsheetRows(content: string): ExcelCellInput[][] | null {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const separatorIndex = lines.findIndex((line) => isMarkdownTableSeparator(line))
  if (separatorIndex <= 0) return null

  const startIndex = separatorIndex - 1
  const tableLines: string[] = []
  for (let index = startIndex; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (isMarkdownTableSeparator(line)) continue
    if (!parseMarkdownTableRow(line)) break
    tableLines.push(line)
  }

  const rows = tableLines
    .slice(0, 100_000)
    .map((line) =>
      (parseMarkdownTableRow(line) ?? []).slice(0, 1000).map(coerceSpreadsheetTextCell)
    )
    .filter((row) => row.length > 0)

  return rows.length ? rows : null
}

function parseDelimitedSpreadsheetLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') {
      if (inQuotes && line[index + 1] === '"') {
        current += '"'
        index += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (char === delimiter && !inQuotes) {
      cells.push(current)
      current = ''
      continue
    }

    current += char
  }

  cells.push(current)
  return cells
}

function coerceSpreadsheetUnknownCell(value: unknown): ExcelCellInput {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return value
  }

  if (value instanceof Date) {
    return { dateValue: value.toISOString() }
  }

  if (typeof value === 'object' && value !== null) {
    return value as ExcelCellInput
  }

  return String(value ?? '')
}

function coerceSpreadsheetTextCell(value: string): ExcelCellInput {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true'
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

function normalizeSheetName(name: string, index: number): string {
  const cleaned = name.replaceAll(/[*?:/\\[\]]/g, '-').trim()
  return (cleaned || `Sheet ${index + 1}`).slice(0, 31)
}

function toArgbColor(hex: string): string {
  // Accept 6-digit or 8-digit hex; prepend FF alpha if needed
  return hex.length === 6 ? `FF${hex.toUpperCase()}` : hex.toUpperCase()
}

function applyExcelFont(target: { font?: object }, font?: ExcelFont): void {
  if (!font) return
  target.font = {
    name: font.name,
    size: font.size,
    bold: font.bold,
    italic: font.italic,
    underline: font.underline,
    strike: font.strike,
    color: font.color ? { argb: toArgbColor(font.color) } : undefined,
  }
}

function applyExcelFill(target: { fill?: object }, fill?: ExcelFill): void {
  if (!fill) return
  if (fill.type === 'gradient') {
    target.fill = {
      type: 'gradient',
      gradient: fill.gradient ?? 'angle',
      degree: fill.degree ?? 0,
      stops:
        fill.stops?.map((s) => ({ position: s.position, color: { argb: toArgbColor(s.color) } })) ??
        [],
    }
  } else {
    target.fill = {
      type: 'pattern',
      pattern: (fill as { type: 'pattern'; pattern?: string }).pattern ?? 'solid',
      fgColor: (fill as { fgColor?: string }).fgColor
        ? { argb: toArgbColor((fill as { fgColor?: string }).fgColor!) }
        : undefined,
      bgColor: (fill as { bgColor?: string }).bgColor
        ? { argb: toArgbColor((fill as { bgColor?: string }).bgColor!) }
        : undefined,
    }
  }
}

function applyExcelBorder(target: { border?: object }, border?: ExcelBorders): void {
  if (!border) return
  const side = (b?: ExcelBorderSide): object | undefined =>
    b
      ? { style: b.style ?? 'thin', color: b.color ? { argb: toArgbColor(b.color) } : undefined }
      : undefined
  target.border = {
    top: side(border.top),
    left: side(border.left),
    bottom: side(border.bottom),
    right: side(border.right),
  }
}

function applyExcelAlignment(target: { alignment?: object }, alignment?: ExcelAlignment): void {
  if (!alignment) return
  target.alignment = alignment
}

type ExcelCellBuildResult = {
  excelValue: CellValue
  cellStyle: object
  rowHeight?: number
  link?: { hyperlink: string; tooltip?: string }
  richText?: Array<{ text: string; font?: object }>
  colSpan?: number
  rowSpan?: number
}

function buildExcelCellValue(cell: ExcelCellInput): ExcelCellBuildResult {
  if (cell === null || typeof cell !== 'object') {
    // Primitive: string with leading = is a formula
    if (typeof cell === 'string' && cell.startsWith('=') && cell.length > 1) {
      return { excelValue: { formula: cell.slice(1) }, cellStyle: {} }
    }
    return { excelValue: cell as CellValue, cellStyle: {} }
  }

  const obj = cell as Exclude<ExcelCellInput, string | number | boolean | null>
  const cellStyle: Record<string, unknown> = {}

  applyExcelFont(cellStyle, obj.font)
  applyExcelFill(cellStyle, obj.fill)
  applyExcelBorder(cellStyle, obj.border)
  applyExcelAlignment(cellStyle, obj.alignment)
  if (obj.numFmt) cellStyle.numFmt = obj.numFmt

  let excelValue: CellValue
  if (obj.richText?.length) {
    excelValue = {
      richText: obj.richText.map((rt) => ({
        text: rt.text,
        font: rt.font
          ? {
              name: rt.font.name,
              size: rt.font.size,
              bold: rt.font.bold,
              italic: rt.font.italic,
              color: rt.font.color ? { argb: toArgbColor(rt.font.color) } : undefined,
            }
          : undefined,
      })),
    }
  } else if (obj.formula) {
    excelValue = { formula: obj.formula }
  } else if (obj.dateValue) {
    excelValue = new Date(obj.dateValue)
  } else {
    excelValue = (obj.value ?? null) as CellValue
  }

  let link: { hyperlink: string; tooltip?: string } | undefined
  if (obj.link) link = { hyperlink: obj.link, tooltip: obj.tooltip }

  return {
    excelValue,
    cellStyle,
    rowHeight: obj.rowHeight,
    link,
    colSpan: obj.colSpan,
    rowSpan: obj.rowSpan,
  }
}

function applyAutoWidths(sheet: ReturnType<Workbook['addWorksheet']>): void {
  sheet.columns.forEach((column) => {
    let maxLength = 10
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text =
        typeof cell.value === 'object' && cell.value !== null && 'formula' in cell.value
          ? `=${String((cell.value as { formula: string }).formula)}`
          : String(cell.value ?? '')
      maxLength = Math.max(maxLength, Math.min(60, text.length + 2))
    })
    if (!column.width || column.width < maxLength) column.width = maxLength
  })
}

const createSpreadsheet: VelaTool<CreateSpreadsheetInput> = {
  description:
    '生成 .xlsx Excel 工作簿。每个单元格可传对象格式，完整控制字体/填充/边框/数字格式/对齐/富文本/超链接/合并单元格/公式。支持多工作表、冻结行列、自定义列宽、Sheet 标签颜色。',
  schema: createSpreadsheetSchema as z.ZodType<CreateSpreadsheetInput>,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const sheets = normalizeSpreadsheetSheets(input)
    if (!sheets.length) {
      throw new AppError(
        'VALIDATION',
        'create_spreadsheet: sheets/content 为空或缺失。请传入结构化 sheets 数组，或传入 CSV/TSV/Markdown 表格字符串。'
      )
    }

    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 Excel 工作簿',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.xlsx', input.overwrite)
      const workbook = new Workbook()
      workbook.creator = input.author ?? 'VelarOS'
      workbook.lastModifiedBy = input.author ?? 'VelarOS'
      workbook.created = new Date()
      workbook.modified = new Date()
      workbook.title = input.title ?? ''

      for (const [sheetIndex, sheetInput] of sheets.entries()) {
        const freezeRows = sheetInput.freezeRows ?? 0
        const freezeCols = sheetInput.freezeCols ?? 0
        const hasFreezeRows = freezeRows > 0
        const hasFreezeCols = freezeCols > 0

        const sheet = workbook.addWorksheet(normalizeSheetName(sheetInput.name, sheetIndex), {
          views:
            hasFreezeRows || hasFreezeCols
              ? [
                  {
                    state: 'frozen',
                    xSplit: hasFreezeCols ? freezeCols : 0,
                    ySplit: hasFreezeRows ? freezeRows : 0,
                  },
                ]
              : undefined,
          properties: sheetInput.tabColor
            ? { tabColor: { argb: toArgbColor(sheetInput.tabColor) } }
            : undefined,
        })

        // Column definitions
        if (sheetInput.columns?.length) {
          sheet.columns = sheetInput.columns.map((col) => {
            if (typeof col === 'string') return { header: col }
            return {
              header: col.header,
              key: col.key,
              width: col.width,
              style: col.style as object,
            }
          })
        }

        // Rows
        for (const rowData of sheetInput.rows) {
          const excelRow = sheet.addRow([])
          let firstRowHeight: number | undefined

          // Track merge regions
          const mergeOps: Array<{
            startCol: number
            colSpan: number
            rowSpan: number
            rowNum: number
          }> = []

          for (let colIdx = 0; colIdx < rowData.length; colIdx++) {
            const cellInput = rowData[colIdx]!
            const cell = excelRow.getCell(colIdx + 1)
            const { excelValue, cellStyle, rowHeight, link, colSpan, rowSpan } =
              buildExcelCellValue(cellInput)

            cell.value = excelValue
            if (link)
              cell.value = {
                text: String(excelValue ?? ''),
                hyperlink: link.hyperlink,
                tooltip: link.tooltip,
              } as CellHyperlinkValue
            Object.assign(cell, cellStyle)

            if (rowHeight !== undefined && firstRowHeight === undefined) {
              firstRowHeight = rowHeight
            }

            if ((colSpan && colSpan > 1) || (rowSpan && rowSpan > 1)) {
              mergeOps.push({
                startCol: colIdx + 1,
                colSpan: colSpan ?? 1,
                rowSpan: rowSpan ?? 1,
                rowNum: excelRow.number,
              })
            }
          }

          if (firstRowHeight) excelRow.height = firstRowHeight

          // Apply merges
          for (const m of mergeOps) {
            const endCol = m.startCol + m.colSpan - 1
            const endRow = m.rowNum + m.rowSpan - 1
            sheet.mergeCells(m.rowNum, m.startCol, endRow, endCol)
          }
        }

        // Auto-fit widths for columns that don't have explicit width
        applyAutoWidths(sheet)
      }

      const buffer = await workbook.xlsx.writeBuffer()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'xlsx')
    })
  },
}

// ─────────────────────────────────────────────
// PDF helpers/tools
// ─────────────────────────────────────────────

function applyPdfMetadata(document: PDFDocument, metadata?: PdfMetadataInput): void {
  if (!metadata) return
  if (metadata.title) document.setTitle(metadata.title)
  if (metadata.author) document.setAuthor(metadata.author)
  if (metadata.subject) document.setSubject(metadata.subject)
  if (metadata.keywords?.length) document.setKeywords(metadata.keywords)
}

function applyPdfTextStamp(args: {
  page: PDFPage
  stamp: PdfTextStampInput
  font: Awaited<ReturnType<PDFDocument['embedFont']>>
}): void {
  const size = args.stamp.size ?? 14
  args.page.drawText(args.stamp.text, {
    x: args.stamp.x ?? 48,
    y: args.stamp.y ?? 48,
    size,
    font: args.font,
    color: parsePdfColor(args.stamp.color),
    opacity: args.stamp.opacity ?? 0.9,
  })
}

async function runOfficeSystemCommand(
  ctx: OfficeToolContext,
  command: string,
  cwd: string,
  timeoutMs = 120_000
): Promise<SystemCommandResult> {
  return ctx.system.runCommand(
    command,
    {
      cwd,
      timeoutMs,
      maxOutputChars: 20_000,
    },
    false
  )
}

async function resolveLibreOfficeCommand(
  ctx: OfficeToolContext
): Promise<SystemEnvironmentCommandAvailability | null> {
  return findAvailableCommand(ctx, [
    'soffice',
    'libreoffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice',
  ])
}

function createCommandFailureResult(input: {
  outputPath: string
  kind: OfficeOutput['kind']
  operation: string
  commandResult: SystemCommandResult
}): Record<string, unknown> {
  return {
    changed: false,
    kind: input.kind,
    outputPath: input.outputPath,
    commandResult: input.commandResult,
    message: `${input.operation}失败：外部命令退出码 ${input.commandResult.exitCode ?? 'unknown'}。请查看 stdout/stderr。`,
  }
}

const convertWordToPdf: VelaTool<ConvertWordToPdfInput> = {
  description:
    '将 Word 文档（.docx/.doc）转换为 .pdf。使用本机 LibreOffice/soffice headless 转换，保留原文档排版；缺少 LibreOffice 时会返回安装建议。',
  schema: convertWordToPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'Word 转 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const libreOffice = await resolveLibreOfficeCommand(ctx)
      if (!libreOffice) {
        return buildMissingSystemToolResult({
          ctx,
          command: 'soffice',
          reason: '需要使用 LibreOffice headless 将 Word 文档转换为 PDF。',
          message: '当前 shell 未找到 soffice/libreoffice，暂时无法执行 Word 转 PDF。',
          alternatives: [
            createBrowserOnlineAlternative({
              zhDescription:
                '不安装本机 LibreOffice，改用 Browser Use 打开在线 Word 转 PDF 服务；上传本地文件前会先确认目标网站和隐私风险。',
              enDescription:
                'Skip local LibreOffice and use Browser Use with an online Word-to-PDF service; confirm the target site and privacy risk before uploading files.',
              zhDraft:
                '我暂时不安装 LibreOffice。请改用 Browser Use 的线上流程继续刚才的 Word 转 PDF 任务；如果需要上传本地 Word 文件到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。',
              enDraft:
                'I do not want to install LibreOffice right now. Please use the Browser Use online workflow for the previous Word-to-PDF task. If you need to upload my local Word file to a third-party site, tell me the target site and privacy risk first and wait for confirmation.',
            }),
          ],
        })
      }

      const inputPath = await resolveOfficeInputPathWithExtensions(ctx, input.inputPath, [
        '.docx',
        '.doc',
      ])
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-word-pdf-'))

      try {
        const command = [
          commandExecutable(libreOffice),
          '--headless',
          '--convert-to',
          'pdf',
          '--outdir',
          quoteShellArg(tempDir),
          quoteShellArg(inputPath),
        ].join(' ')
        const commandResult = await runOfficeSystemCommand(
          ctx,
          command,
          dirname(inputPath),
          180_000
        )
        if (!commandResult.success) {
          return createCommandFailureResult({
            outputPath: output.path,
            kind: 'pdf',
            operation: 'Word 转 PDF',
            commandResult,
          })
        }

        const generatedPdf = await findGeneratedPdf(
          tempDir,
          `${basename(inputPath, extname(inputPath))}.pdf`
        )
        if (!generatedPdf) {
          throw new AppError('EXECUTION', 'Word 转 PDF 命令已结束，但没有生成 PDF 文件。')
        }

        return {
          ...(await copyOfficeOutput(output, generatedPdf, 'pdf')),
          converter: libreOffice.name,
          commandResult,
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      }
    })
  },
}

const convertPdfToWord: VelaTool<ConvertPdfToWordInput> = {
  description:
    '将 PDF 中可提取的文本转换为 .docx Word 文档。适合 PDF→Word、PDF 文本提取后再编辑；扫描件或图片型 PDF 可能只得到少量文本。',
  schema: convertPdfToWordSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'PDF 转 Word',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.docx', input.overwrite)
      const pages = await extractPdfTextPages(inputPath, input.maxPages)
      const blocks = buildWordBlocksFromPdfPages(pages)
      const document = new Document({
        title: input.title ?? `Converted from ${input.inputPath}`,
        creator: input.author ?? 'VelarOS',
        sections: [{ children: buildWordChildren({ title: input.title, blocks }) }],
      })
      const buffer = await Packer.toBuffer(document)
      return writeOfficeBuffer(output, buffer, 'docx')
    })
  },
}

function getDefaultLatexSourcePath(outputPath: string): string {
  const extension = extname(outputPath)
  return extension ? `${outputPath.slice(0, -extension.length)}.tex` : `${outputPath}.tex`
}

function resolveLatexCompilerCandidates(compiler?: LatexCompiler): string[] {
  switch (compiler ?? 'auto') {
    case 'tectonic':
      return ['tectonic']
    case 'latexmk':
      return ['latexmk']
    case 'xelatex':
      return ['xelatex']
    case 'pdflatex':
      return ['pdflatex']
    case 'auto':
      return ['tectonic', 'latexmk', 'xelatex', 'pdflatex']
  }
}

async function resolveLatexCompiler(input: {
  ctx: OfficeToolContext
  compiler?: LatexCompiler
}): Promise<SystemEnvironmentCommandAvailability | null> {
  return findAvailableCommand(input.ctx, resolveLatexCompilerCandidates(input.compiler))
}

function buildLatexCompileCommands(input: {
  compiler: SystemEnvironmentCommandAvailability
  sourceFileName: string
  tempDir: string
  runs?: number
}): string[] {
  const executable = commandExecutable(input.compiler)
  const quotedSource = quoteShellArg(input.sourceFileName)
  const quotedTempDir = quoteShellArg(input.tempDir)

  switch (input.compiler.name) {
    case 'tectonic':
      return [
        [
          executable,
          '--keep-logs',
          '--keep-intermediates',
          '--outdir',
          quotedTempDir,
          quotedSource,
        ].join(' '),
      ]
    case 'latexmk':
      return [
        [
          executable,
          '-pdf',
          '-interaction=nonstopmode',
          '-halt-on-error',
          `-outdir=${quotedTempDir}`,
          quotedSource,
        ].join(' '),
      ]
    case 'xelatex':
    case 'pdflatex': {
      const runCount = input.runs ?? 2
      const command = [
        executable,
        '-interaction=nonstopmode',
        '-halt-on-error',
        `-output-directory=${quotedTempDir}`,
        quotedSource,
      ].join(' ')
      return Array.from({ length: runCount }, () => command)
    }
    default:
      return [
        [
          executable,
          '-interaction=nonstopmode',
          '-halt-on-error',
          `-output-directory=${quotedTempDir}`,
          quotedSource,
        ].join(' '),
      ]
  }
}

async function runLatexCompileCommands(input: {
  ctx: OfficeToolContext
  commands: string[]
  cwd: string
}): Promise<SystemCommandResult[]> {
  const results: SystemCommandResult[] = []
  for (const command of input.commands) {
    const result = await runOfficeSystemCommand(input.ctx, command, input.cwd, 180_000)
    results.push(result)
    if (!result.success) {
      break
    }
  }

  return results
}

const createLatexPdf: VelaTool<CreateLatexPdfInput> = {
  description:
    '编写 LaTeX 源码并输出 PDF。工具会把 latexSource 写入 .tex，然后使用 tectonic/latexmk/xelatex/pdflatex 编译成 .pdf；适合论文、数学公式、严肃排版和需要 LaTeX 的 PDF 产物。',
  schema: createLatexPdfSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: 'LaTeX 生成 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const compiler = await resolveLatexCompiler({ ctx, compiler: input.compiler })
      if (!compiler) {
        const requestedCommand =
          input.compiler && input.compiler !== 'auto' ? input.compiler : 'tectonic'
        return buildMissingSystemToolResult({
          ctx,
          command: requestedCommand,
          reason: '需要 LaTeX 编译器将模型编写的 .tex 源码转换为 PDF。',
          message: '当前 shell 未找到可用的 LaTeX 编译器，暂时无法生成 PDF。',
          alternatives: [
            createBrowserOnlineAlternative({
              zhDescription:
                '不安装本机 LaTeX 编译器，改用 Browser Use 打开在线 LaTeX 编译服务；粘贴源码或上传文件前会先确认目标网站和隐私风险。',
              enDescription:
                'Skip local LaTeX tooling and use Browser Use with an online LaTeX compiler; confirm the target site and privacy risk before pasting source or uploading files.',
              zhDraft:
                '我暂时不安装 LaTeX 编译器。请改用 Browser Use 的线上流程继续刚才的 LaTeX 转 PDF 任务；如果需要把 LaTeX 源码粘贴或上传到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。',
              enDraft:
                'I do not want to install a LaTeX compiler right now. Please use the Browser Use online workflow for the previous LaTeX-to-PDF task. If you need to paste or upload LaTeX source to a third-party site, tell me the target site and privacy risk first and wait for confirmation.',
            }),
          ],
        })
      }

      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const source = await prepareOfficeOutputPath(
        ctx,
        input.sourcePath ?? getDefaultLatexSourcePath(input.outputPath),
        '.tex',
        input.overwrite
      )
      await writeFile(source.path, input.latexSource, 'utf8')

      const tempDir = await mkdtemp(join(tmpdir(), 'velaros-office-latex-pdf-'))

      try {
        const commands = buildLatexCompileCommands({
          compiler,
          sourceFileName: basename(source.path),
          tempDir,
          runs: input.runs,
        })
        const commandResults = await runLatexCompileCommands({
          ctx,
          commands,
          cwd: dirname(source.path),
        })
        const lastResult = commandResults.at(-1)
        if (!lastResult?.success) {
          return {
            changed: true,
            pdfCreated: false,
            kind: 'pdf',
            sourcePath: source.path,
            outputPath: output.path,
            compiler: compiler.name,
            commandResults,
            message:
              'LaTeX 源码已写入，但 PDF 编译失败；请查看 stdout/stderr 后修正源码或换用编译器。',
          }
        }

        const generatedPdf = await findGeneratedPdf(
          tempDir,
          `${basename(source.path, extname(source.path))}.pdf`
        )
        if (!generatedPdf) {
          throw new AppError('EXECUTION', 'LaTeX 编译命令已结束，但没有生成 PDF 文件。')
        }

        return {
          ...(await copyOfficeOutput(output, generatedPdf, 'pdf')),
          sourcePath: source.path,
          sourceCreated: source.created,
          compiler: compiler.name,
          commandResults,
        }
      } finally {
        await rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      }
    })
  },
}

const editPdfDocument: VelaTool<EditPdfDocumentInput> = {
  description:
    '直接修改现有 PDF：复制/拆分/重排页面、删除页面、旋转页面、添加文字水印或标注、修改元数据，并输出为新的 .pdf。',
  schema: editPdfDocumentSchema,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '编辑 PDF',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) {
      return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPath(ctx, input.inputPath, '.pdf')
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pdf', input.overwrite)
      const sourceDocument = await PDFDocument.load(await readFile(inputPath))
      const outputDocument = await PDFDocument.create()
      const sourcePageNumbers = resolvePdfPageNumbers(
        sourceDocument.getPageCount(),
        input.pageSelection,
        input.removePages
      )
      const copiedPages = await outputDocument.copyPages(
        sourceDocument,
        sourcePageNumbers.map((page) => page - 1)
      )

      copiedPages.forEach((page) => outputDocument.addPage(page))
      applyPdfMetadata(outputDocument, input.metadata)

      const rotateBySourcePage = new Map(
        (input.rotatePages ?? []).map((entry) => [entry.page, entry.degrees] as const)
      )
      const font = await outputDocument.embedFont(StandardFonts.Helvetica)
      const outputPages = outputDocument.getPages()

      outputPages.forEach((page, index) => {
        const sourcePageNumber = sourcePageNumbers[index] ?? index + 1
        const rotation = rotateBySourcePage.get(sourcePageNumber)
        if (rotation) {
          page.setRotation(degrees(rotation))
        }

        for (const stamp of input.textStamps ?? []) {
          if (
            stamp.allPages ||
            stamp.page === sourcePageNumber ||
            (!stamp.page && !stamp.allPages)
          ) {
            applyPdfTextStamp({ page, stamp, font })
          }
        }
      })

      const buffer = await outputDocument.save()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'pdf')
    })
  },
}

export const officeTools = {
  create_word_document: createWordDocument,
  create_presentation: createPresentation,
  create_spreadsheet: createSpreadsheet,
  convert_word_to_pdf: convertWordToPdf,
  convert_pdf_to_word: convertPdfToWord,
  create_latex_pdf: createLatexPdf,
  edit_pdf_document: editPdfDocument,
}
