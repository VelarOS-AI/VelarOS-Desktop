/**
 * spreadsheetTool.ts
 *
 * Excel (.xlsx) 工作簿生成工具。
 * 依赖：officeShared（共享类型 + 路径辅助）
 * 复用了 parseMarkdownTableRow / isMarkdownTableSeparator（从 wordTool 内联一份轻量版本）
 */
import { type CellValue, Workbook } from 'exceljs'
import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  buildWorkspaceMutationSkippedResult,
  OfficeDocumentWriteCapability,
  type OfficeToolContext,
  outputPathSchema,
  prepareOfficeOutputPath,
  runWithDirectory,
  toolRequiresWorkspace,
  type VelaTool,
  writeOfficeBuffer,
} from './officeShared'

const log = logRuntime.tag('SpreadsheetTool')

// ─── Types ─────────────────────────────────────────────────────────────────────

// Excel 字体配置，最终会被 applyExcelFont 转成 ExcelJS 的 cell.font。
export type ExcelFont = {
  name?: string
  size?: number
  bold?: boolean
  italic?: boolean
  underline?: boolean | 'none' | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting'
  strike?: boolean
  color?: string
}

// Excel 填充配置，支持纯色 pattern 和渐变 gradient 两类。
export type ExcelFill =
  | { type: 'pattern'; pattern?: string; fgColor?: string; bgColor?: string }
  | {
      type: 'gradient'
      gradient?: 'angle' | 'path'
      degree?: number
      stops?: Array<{ position: number; color: string }>
    }

// 单条边框边的样式，ExcelJS 会按 top/left/bottom/right 分别接收。
export type ExcelBorderSide = {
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
  color?: string
}

// 一个单元格的四边边框定义。
export type ExcelBorders = {
  top?: ExcelBorderSide
  left?: ExcelBorderSide
  bottom?: ExcelBorderSide
  right?: ExcelBorderSide
}

// 对齐配置直接映射到 ExcelJS 的 alignment，控制水平/垂直对齐、换行和缩进。
export type ExcelAlignment = {
  horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed'
  vertical?: 'top' | 'middle' | 'bottom' | 'distributed' | 'justify'
  wrapText?: boolean
  shrinkToFit?: boolean
  indent?: number
  textRotation?: number
}

// 单元格输入支持简单值，也支持对象格式来声明公式、富文本、样式、超链接和合并范围。
export type ExcelCellInput = LooseOptional<
  | string
  | number
  | boolean
  | {
      value?: string | number | boolean
      dateValue?: string
      formula?: string
      numFmt?: string
      font?: ExcelFont
      fill?: ExcelFill
      border?: ExcelBorders
      alignment?: ExcelAlignment
      rowHeight?: number
      link?: string
      tooltip?: string
      richText?: Array<{ text: string; font?: ExcelFont }>
      colSpan?: number
      rowSpan?: number
    }
>

// 列定义既可以只给表头，也可以给 key、列宽和默认列样式。
export type ExcelColumnDef =
  | string
  | {
      header: string
      key?: string
      width?: number
      style?: { numFmt?: string; font?: ExcelFont; fill?: ExcelFill; alignment?: ExcelAlignment }
    }

// 单个工作表输入；冻结行列和标签颜色在创建 worksheet 时使用。
export type SpreadsheetSheetInput = {
  name: string
  columns?: ExcelColumnDef[]
  rows: ExcelCellInput[][]
  freezeRows?: number
  freezeCols?: number
  tabColor?: string
  showGridLines?: boolean
}

// 工具入口参数；sheets/content 二选一，content 会被自动解析成单张表。
export type CreateSpreadsheetInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  sheets?: SpreadsheetSheetInput[] | string
  content?: string
  overwrite?: boolean
}

// ─── Zod schema ────────────────────────────────────────────────────────────────

// 字体 schema 保持宽松，便于把 ExcelJS 支持但类型未完全枚举的值透传下去。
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

// 对象单元格 schema 承载样式、公式、日期、富文本和合并单元格信息。
const excelCellObjectSchema = z.object({
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  dateValue: z.string().datetime().optional(),
  formula: z.string().optional(),
  numFmt: z.string().optional(),
  font: excelFontSchema,
  fill: z.record(z.string(), z.any()).optional(),
  border: z.record(z.string(), z.any()).optional(),
  alignment: z.record(z.string(), z.any()).optional(),
  rowHeight: z.number().optional(),
  link: z.string().optional(),
  tooltip: z.string().optional(),
  richText: z.array(z.object({ text: z.string(), font: excelFontSchema })).optional(),
  colSpan: z.number().int().positive().optional(),
  rowSpan: z.number().int().positive().optional(),
})

// 简单单元格和对象单元格共用一个 union，方便用户按复杂度逐步输入。
const excelCellSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  excelCellObjectSchema,
])

// 列定义允许简写字符串，也允许对象形式设置宽度和默认样式。
const excelColumnDefSchema = z.union([
  z.string(),
  z.object({
    header: z.string(),
    key: z.string().optional(),
    width: z.number().optional(),
    style: z.record(z.string(), z.any()).optional(),
  }),
])

// 结构化 sheets 数组的校验：限制工作表数量、行数和列数，避免一次生成过大文件。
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

// sheets 既可以是结构化数组，也可以是待解析的 CSV/TSV/Markdown 表格文本。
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

// 创建工作簿的入口 schema，最后 refine 保证至少有一种内容来源。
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
  .refine((input) => isPresent(input.sheets) || isNonBlankString(input.content), {
    path: ['sheets'],
    message: 'sheets 或 content 至少提供一个。',
  })

const createSpreadsheetPresetSchema = z.object({
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  content: z
    .string()
    .min(1)
    .max(1_000_000)
    .describe('CSV、TSV、Markdown 表格或 JSON rows；工具会自动转为单张工作表。'),
  overwrite: z.boolean().optional(),
})

type CreateSpreadsheetPresetInput = z.infer<typeof createSpreadsheetPresetSchema>

function normalizeCreateSpreadsheetPreset(
  input: CreateSpreadsheetPresetInput
): CreateSpreadsheetInput {
  return {
    outputPath: input.outputPath,
    title: input.title,
    content: input.content,
    overwrite: input.overwrite,
  }
}

const createSpreadsheetGuidedSchema = z.object({
  cwd: z.string().optional(),
  outputPath: outputPathSchema,
  title: z.string().min(1).max(200).optional(),
  author: z.string().min(1).max(120).optional(),
  content: z
    .string()
    .min(1)
    .max(1_000_000)
    .describe('CSV、TSV、Markdown 表格或 JSON rows；多工作表/样式/公式对象请切到 direct/expert。'),
  overwrite: z.boolean().optional(),
})

type CreateSpreadsheetGuidedInput = z.infer<typeof createSpreadsheetGuidedSchema>

function normalizeCreateSpreadsheetGuided(
  input: CreateSpreadsheetGuidedInput
): CreateSpreadsheetInput {
  return {
    ...input,
    content: input.content,
  }
}

// ─── Content normalization ──────────────────────────────────────────────────────

// 将工具入口的 sheets/content 统一整理成 SpreadsheetSheetInput[]，执行阶段只处理这一种结构。
function normalizeSpreadsheetSheets(input: CreateSpreadsheetInput): SpreadsheetSheetInput[] {
  // 结构化 sheets 已经包含完整工作表信息，直接返回。
  if (isArray(input.sheets)) return input.sheets
  // 字符串 sheets 优先于 content，二者都会走自动表格解析。
  const content = isString(input.sheets) ? input.sheets : input.content
  if (!isString(content)) return []
  const rows = parseSpreadsheetContentRows(content)
  if (rows.isEmpty) return []
  // 文本输入默认生成单张工作表，并在有表头时冻结第一行。
  return [
    {
      name: input.title ?? 'Sheet 1',
      rows,
      freezeRows: rows.length > 1 ? 1 : 0,
      showGridLines: true,
    },
  ]
}

// 解析文本表格的总入口：优先 JSON，其次 Markdown 表格，最后按 CSV/TSV 处理。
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

// 支持 JSON 数组，或形如 { rows: [...] } 的对象，便于工具调用方直接传结构化行数据。
function parseJsonSpreadsheetRows(content: string): Nullable<ExcelCellInput[][]> {
  if (!/^(?:\[|{)/.test(content)) return null
  try {
    const parsed = JSON.parse(content) as unknown
    const rows = isArray(parsed)
      ? parsed
      : isObject(parsed) && isPresent(parsed) && 'rows' in parsed
        ? (parsed as { rows?: unknown }).rows
        : null
    if (!isArray(rows)) return null
    return rows
      .slice(0, 100_000)
      .map((row) => {
        const cells = isArray(row) ? row : [row]
        return cells.slice(0, 1000).map(coerceSpreadsheetUnknownCell)
      })
      .filter((row) => row.length > 0)
  } catch (error) {
    log.debug('解析电子表格 JSON 行失败', { error })
    return null
  }
}

// 从 Markdown 表格中取出表头和数据行；分隔线下面遇到非表格行就停止。
function parseMarkdownSpreadsheetRows(content: string): Nullable<ExcelCellInput[][]> {
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const separatorIndex = lines.findIndex((line) => isMarkdownTableSeparatorLine(line))
  if (separatorIndex <= 0) return null
  const tableLines: string[] = []
  for (let index = separatorIndex - 1; index < lines.length; index += 1) {
    const line = trimmedStringOrEmpty(lines[index])
    if (isMarkdownTableSeparatorLine(line)) continue
    if (!parseMarkdownTableRowLine(line)) break
    tableLines.push(line)
  }
  const rows = tableLines
    .slice(0, 100_000)
    .map((line) =>
      (parseMarkdownTableRowLine(line) ?? []).slice(0, 1000).map(coerceSpreadsheetTextCell)
    )
    .filter((row) => row.length > 0)
  return !rows.isEmpty ? rows : null
}

// 解析单行 Markdown 表格，保留中间空单元格并去掉首尾管道。
function parseMarkdownTableRowLine(line: string): Nullable<string[]> {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return null
  let cells = trimmed.split('|')
  if (trimmed.startsWith('|')) cells = cells.slice(1)
  if (trimmed.endsWith('|')) cells = cells.slice(0, -1)
  const normalized = cells.map((c) => c.trim())
  return normalized.length >= 2 ? normalized : null
}

// Markdown 表头分隔线形如 | --- | :---: |，用于识别表格块。
function isMarkdownTableSeparatorLine(line: string): boolean {
  const row = parseMarkdownTableRowLine(line)
  return !!row?.length && row.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

// 轻量 CSV/TSV 行解析器，处理双引号包裹字段和 "" 转义。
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

// JSON 输入里的未知值会被尽量转换成 Excel 可接受的简单值或对象单元格。
function coerceSpreadsheetUnknownCell(value: unknown): ExcelCellInput {
  if (isString(value) || isNumber(value) || isBoolean(value) || !isPresent(value)) return value
  if (value instanceof Date) return { dateValue: value.toISOString() }
  if (isObject(value) && isPresent(value)) return value
  return String(value ?? '')
}

// 文本表格里的单元格会自动识别布尔值和数字，减少生成后再手动改格式的成本。
function coerceSpreadsheetTextCell(value: string): ExcelCellInput {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true'
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

// ─── Formatting helpers ─────────────────────────────────────────────────────────

// Excel 工作表名不能包含部分特殊字符，且最长 31 个字符。
function normalizeSheetName(name: string, index: number): string {
  return (name.replaceAll(/[*?:/\\[\]]/g, '-').trim() || `Sheet ${index + 1}`).slice(0, 31)
}

// ExcelJS 使用 ARGB；用户常传 6 位 RGB，这里自动补上不透明 Alpha。
function toArgbColor(hex: string): string {
  return hex.length === 6 ? `FF${hex.toUpperCase()}` : hex.toUpperCase()
}

// 把工具层字体配置翻译成 ExcelJS 单元格字体对象。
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

// 把 pattern/gradient 填充翻译成 ExcelJS 的 fill 对象。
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

// 将四边边框分别转换成 ExcelJS 的 top/left/bottom/right 配置。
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

// 对齐配置无需额外转换，直接挂到 ExcelJS cell.alignment。
function applyExcelAlignment(target: { alignment?: object }, alignment?: ExcelAlignment): void {
  if (!alignment) return
  target.alignment = alignment
}

// buildExcelCellValue 的中间结果：值、样式和布局信息拆开，便于执行阶段统一应用。
type ExcelCellBuildResult = {
  excelValue: CellValue
  cellStyle: object
  rowHeight?: number
  link?: { hyperlink: string; tooltip?: string }
  colSpan?: number
  rowSpan?: number
}

// 将一个工具层单元格转换为 ExcelJS 能写入的值和样式。
function buildExcelCellValue(cell: ExcelCellInput): ExcelCellBuildResult {
  if (!isPresent(cell) || !isObject(cell)) {
    // 简单字符串以 = 开头时按公式写入，保持用户常见的 Excel 输入习惯。
    if (isString(cell) && cell.startsWith('=') && cell.length > 1)
      return { excelValue: { formula: cell.slice(1) }, cellStyle: {} }
    return { excelValue: cell, cellStyle: {} }
  }
  const obj = cell
  const cellStyle: Record<string, unknown> = {}
  // 对象单元格先累积样式，再根据值类型决定实际写入内容。
  applyExcelFont(cellStyle, obj.font)
  applyExcelFill(cellStyle, obj.fill)
  applyExcelBorder(cellStyle, obj.border)
  applyExcelAlignment(cellStyle, obj.alignment)
  if (obj.numFmt) cellStyle.numFmt = obj.numFmt

  let excelValue: CellValue
  if (!!obj.richText && !obj.richText.isEmpty) {
    // 富文本会把每段文字及其字体单独传给 ExcelJS。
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
    excelValue = toNullable(obj.value)
  }
  const link = obj.link ? { hyperlink: obj.link, tooltip: obj.tooltip } : undefined
  return {
    excelValue,
    cellStyle,
    rowHeight: obj.rowHeight,
    link,
    colSpan: obj.colSpan,
    rowSpan: obj.rowSpan,
  }
}

// 根据已有内容估算列宽，避免生成的 Excel 打开后大量内容被截断。
function applyAutoWidths(sheet: ReturnType<Workbook['addWorksheet']>): void {
  sheet.columns.forEach((column) => {
    let maxLength = 10
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text =
        isObject(cell.value) && isPresent(cell.value) && 'formula' in cell.value
          ? `=${String((cell.value as { formula: string }).formula)}`
          : String(cell.value ?? '')
      maxLength = Math.max(maxLength, Math.min(60, text.length + 2))
    })
    if (!column.width || column.width < maxLength) column.width = maxLength
  })
}

// ─── Tool definition ────────────────────────────────────────────────────────────

export const createSpreadsheet: VelaTool<CreateSpreadsheetInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '生成 .xlsx Excel 工作簿。每个单元格可传对象格式，完整控制字体/填充/边框/数字格式/对齐/富文本/超链接/合并单元格/公式。支持多工作表、冻结行列、自定义列宽、Sheet 标签颜色。',
  }),
  schema: createSpreadsheetSchema as z.ZodType<CreateSpreadsheetInput>,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'office',
        description:
          '生成 Excel 工作簿；只需 outputPath、content，可选 title/overwrite。content 支持 CSV、TSV、Markdown 表格或 JSON rows。',
      }),
      schema: createSpreadsheetPresetSchema,
      normalize: normalizeCreateSpreadsheetPreset,
    },
    guided: {
      description: toolDescription({
        categoryId: 'office',
        description:
          '生成 Excel 工作簿；使用文本表格/JSON rows 加常见元数据。多工作表、公式对象和单元格样式保留给 direct/expert。',
      }),
      schema: createSpreadsheetGuidedSchema,
      normalize: normalizeCreateSpreadsheetGuided,
    },
  },
  permissions: ['fs:read', 'fs:write'],
  capabilities: OfficeDocumentWriteCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreateSpreadsheetInput, ctx: OfficeToolContext) => {
    // 先把所有输入规整为工作表数组，后续生成逻辑只关心 sheets。
    const sheets = normalizeSpreadsheetSheets(input)
    if (sheets.isEmpty)
      throw new AppError(
        'VALIDATION',
        'create_spreadsheet: sheets/content 为空或缺失。请传入结构化 sheets 数组，或传入 CSV/TSV/Markdown 表格字符串。'
      )
    ctx.abortSignal.throwIfAborted()
    // 写文件前统一走工作区授权，确保用户知道会修改哪个路径。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 Excel 工作簿',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.xlsx', input.overwrite)
      const workbook = new Workbook()
      // 工作簿级元数据写在文件属性里，不影响表格内容。
      workbook.creator = input.author ?? 'VelarOS'
      workbook.lastModifiedBy = input.author ?? 'VelarOS'
      workbook.created = new Date()
      workbook.modified = new Date()
      workbook.title = input.title ?? ''

      for (const [sheetIndex, sheetInput] of sheets.entries()) {
        // 每张表单独创建 worksheet，同时应用冻结窗格和标签颜色。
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

        if (!!sheetInput.columns && !sheetInput.columns.isEmpty) {
          // 列定义主要负责表头、key、宽度和默认列样式。
          sheet.columns = sheetInput.columns.map((col) =>
            isString(col)
              ? { header: col }
              : { header: col.header, key: col.key, width: col.width, style: col.style as object }
          )
        }

        for (const rowData of sheetInput.rows) {
          const excelRow = sheet.addRow([])
          let firstRowHeight: number | undefined
          // 合并单元格要等当前行所有 cell 写完后再执行，避免覆盖未初始化的格子。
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
            // 超链接在 ExcelJS 中是一种特殊 value，需要在基础值之后覆盖。
            if (link)
              cell.value = {
                text: String(excelValue ?? ''),
                hyperlink: link.hyperlink,
                tooltip: link.tooltip,
              }
            Object.assign(cell, cellStyle)
            if (isPresent(rowHeight) && !isPresent(firstRowHeight)) firstRowHeight = rowHeight
            if ((colSpan && colSpan > 1) || (rowSpan && rowSpan > 1))
              mergeOps.push({
                startCol: colIdx + 1,
                colSpan: colSpan ?? 1,
                rowSpan: rowSpan ?? 1,
                rowNum: excelRow.number,
              })
          }

          if (firstRowHeight) excelRow.height = firstRowHeight
          // 统一执行本行声明的合并范围。
          for (const m of mergeOps)
            sheet.mergeCells(
              m.rowNum,
              m.startCol,
              m.rowNum + m.rowSpan - 1,
              m.startCol + m.colSpan - 1
            )
        }

        // 内容全部写入后再自动列宽，避免漏掉后续行的最长文本。
        applyAutoWidths(sheet)
      }

      // ExcelJS 输出 ArrayBuffer，最终转成 Buffer 交给共享写入逻辑。
      const buffer = await workbook.xlsx.writeBuffer()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'xlsx')
    })
  },
}
