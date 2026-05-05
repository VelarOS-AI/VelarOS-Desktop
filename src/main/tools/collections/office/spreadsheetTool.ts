/**
 * spreadsheetTool.ts
 *
 * Excel (.xlsx) 工作簿生成工具。
 * 依赖：officeShared（共享类型 + 路径辅助）
 * 复用了 parseMarkdownTableRow / isMarkdownTableSeparator（从 wordTool 内联一份轻量版本）
 */

import { Workbook, type CellHyperlinkValue, type CellValue } from 'exceljs'
import { z } from 'zod'
import { AppError } from '@shared/error'
import {
  type OfficeToolContext,
  type VelaTool,
  buildWorkspaceMutationSkippedResult,
  outputPathSchema,
  prepareOfficeOutputPath,
  runWithDirectory,
  toolRequiresWorkspace,
  writeOfficeBuffer,
} from './officeShared'

// ─── Types ─────────────────────────────────────────────────────────────────────

export type ExcelFont = { name?: string; size?: number; bold?: boolean; italic?: boolean; underline?: boolean | 'none' | 'single' | 'double' | 'singleAccounting' | 'doubleAccounting'; strike?: boolean; color?: string }

export type ExcelFill = { type: 'pattern'; pattern?: string; fgColor?: string; bgColor?: string } | { type: 'gradient'; gradient?: 'angle' | 'path'; degree?: number; stops?: Array<{ position: number; color: string }> }

export type ExcelBorderSide = { style?: 'thin' | 'dotted' | 'hair' | 'medium' | 'double' | 'thick' | 'dashed' | 'dashDot' | 'dashDotDot' | 'slantDashDot' | 'mediumDashed' | 'mediumDashDotDot' | 'mediumDashDot'; color?: string }

export type ExcelBorders = { top?: ExcelBorderSide; left?: ExcelBorderSide; bottom?: ExcelBorderSide; right?: ExcelBorderSide }

export type ExcelAlignment = { horizontal?: 'left' | 'center' | 'right' | 'fill' | 'justify' | 'centerContinuous' | 'distributed'; vertical?: 'top' | 'middle' | 'bottom' | 'distributed' | 'justify'; wrapText?: boolean; shrinkToFit?: boolean; indent?: number; textRotation?: number }

export type ExcelCellInput =
  | string | number | boolean | null
  | { value?: string | number | boolean | null; dateValue?: string; formula?: string; numFmt?: string; font?: ExcelFont; fill?: ExcelFill; border?: ExcelBorders; alignment?: ExcelAlignment; rowHeight?: number; link?: string; tooltip?: string; richText?: Array<{ text: string; font?: ExcelFont }>; colSpan?: number; rowSpan?: number }

export type ExcelColumnDef = string | { header: string; key?: string; width?: number; style?: { numFmt?: string; font?: ExcelFont; fill?: ExcelFill; alignment?: ExcelAlignment } }

export type SpreadsheetSheetInput = { name: string; columns?: ExcelColumnDef[]; rows: ExcelCellInput[][]; freezeRows?: number; freezeCols?: number; tabColor?: string; showGridLines?: boolean }

export type CreateSpreadsheetInput = { cwd?: string; outputPath: string; title?: string; author?: string; sheets?: SpreadsheetSheetInput[] | string; content?: string; overwrite?: boolean }

// ─── Zod schema ────────────────────────────────────────────────────────────────

const excelFontSchema = z.object({ name: z.string().optional(), size: z.number().optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.union([z.boolean(), z.string()]).optional(), strike: z.boolean().optional(), color: z.string().optional() }).optional()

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

const excelCellSchema = z.union([z.string(), z.number(), z.boolean(), z.null(), excelCellObjectSchema])

const excelColumnDefSchema = z.union([z.string(), z.object({ header: z.string(), key: z.string().optional(), width: z.number().optional(), style: z.record(z.string(), z.any()).optional() })])

const spreadsheetSheetArraySchema = z.array(z.object({ name: z.string().min(1).max(31), columns: z.array(excelColumnDefSchema).optional(), rows: z.array(z.array(excelCellSchema).max(1000)).min(1).max(100_000), freezeRows: z.number().int().min(0).optional(), freezeCols: z.number().int().min(0).optional(), tabColor: z.string().optional(), showGridLines: z.boolean().optional() })).min(1).max(100)

const spreadsheetSheetsInputSchema = z
  .union([spreadsheetSheetArraySchema, z.string().min(1).max(1_000_000).describe('CSV、TSV 或 Markdown 表格内容；工具会自动转为单个工作表。')])
  .describe('Excel 工作表。可传结构化 sheets 数组，也可直接传 CSV/TSV/Markdown 表格字符串。')

const createSpreadsheetSchema = z
  .object({ cwd: z.string().optional(), outputPath: outputPathSchema, title: z.string().min(1).max(200).optional(), author: z.string().min(1).max(120).optional(), sheets: spreadsheetSheetsInputSchema.optional(), content: z.string().min(1).max(1_000_000).optional().describe('CSV、TSV 或 Markdown 表格内容；当不需要精细结构化 sheets 时使用。'), overwrite: z.boolean().optional() })
  .refine((input) => input.sheets !== undefined || (typeof input.content === 'string' && input.content.trim()), { path: ['sheets'], message: 'sheets 或 content 至少提供一个。' })

// ─── Content normalization ──────────────────────────────────────────────────────

function normalizeSpreadsheetSheets(input: CreateSpreadsheetInput): SpreadsheetSheetInput[] {
  if (Array.isArray(input.sheets)) return input.sheets
  const content = typeof input.sheets === 'string' ? input.sheets : input.content
  if (typeof content !== 'string') return []
  const rows = parseSpreadsheetContentRows(content)
  if (!rows.length) return []
  return [{ name: input.title ?? 'Sheet 1', rows, freezeRows: rows.length > 1 ? 1 : 0, showGridLines: true }]
}

function parseSpreadsheetContentRows(content: string): ExcelCellInput[][] {
  const trimmed = content.trim()
  if (!trimmed) return []
  const jsonRows = parseJsonSpreadsheetRows(trimmed)
  if (jsonRows) return jsonRows
  const markdownRows = parseMarkdownSpreadsheetRows(trimmed)
  if (markdownRows) return markdownRows
  const delimiter = trimmed.includes('\t') ? '\t' : ','
  return trimmed.split(/\r?\n/).filter((line) => line.trim()).slice(0, 100_000).map((line) => parseDelimitedSpreadsheetLine(line, delimiter).slice(0, 1000).map(coerceSpreadsheetTextCell))
}

function parseJsonSpreadsheetRows(content: string): ExcelCellInput[][] | null {
  if (!/^[\[{]/.test(content)) return null
  try {
    const parsed = JSON.parse(content) as unknown
    const rows = Array.isArray(parsed) ? parsed : typeof parsed === 'object' && parsed !== null && 'rows' in parsed ? (parsed as { rows?: unknown }).rows : null
    if (!Array.isArray(rows)) return null
    return rows.slice(0, 100_000).map((row) => { const cells = Array.isArray(row) ? row : [row]; return cells.slice(0, 1000).map(coerceSpreadsheetUnknownCell) }).filter((row) => row.length > 0)
  } catch { return null }
}

function parseMarkdownSpreadsheetRows(content: string): ExcelCellInput[][] | null {
  const lines = content.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  const separatorIndex = lines.findIndex((line) => isMarkdownTableSeparatorLine(line))
  if (separatorIndex <= 0) return null
  const tableLines: string[] = []
  for (let index = separatorIndex - 1; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    if (isMarkdownTableSeparatorLine(line)) continue
    if (!parseMarkdownTableRowLine(line)) break
    tableLines.push(line)
  }
  const rows = tableLines.slice(0, 100_000).map((line) => (parseMarkdownTableRowLine(line) ?? []).slice(0, 1000).map(coerceSpreadsheetTextCell)).filter((row) => row.length > 0)
  return rows.length ? rows : null
}

function parseMarkdownTableRowLine(line: string): string[] | null {
  const trimmed = line.trim()
  if (!trimmed.includes('|')) return null
  let cells = trimmed.split('|')
  if (trimmed.startsWith('|')) cells = cells.slice(1)
  if (trimmed.endsWith('|')) cells = cells.slice(0, -1)
  const normalized = cells.map((c) => c.trim())
  return normalized.length >= 2 ? normalized : null
}

function isMarkdownTableSeparatorLine(line: string): boolean {
  const row = parseMarkdownTableRowLine(line)
  return !!row?.length && row.every((cell) => /^:?-{3,}:?$/.test(cell.trim()))
}

function parseDelimitedSpreadsheetLine(line: string, delimiter: string): string[] {
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (char === '"') { if (inQuotes && line[index + 1] === '"') { current += '"'; index += 1 } else { inQuotes = !inQuotes } continue }
    if (char === delimiter && !inQuotes) { cells.push(current); current = ''; continue }
    current += char
  }
  cells.push(current)
  return cells
}

function coerceSpreadsheetUnknownCell(value: unknown): ExcelCellInput {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || value === null) return value
  if (value instanceof Date) return { dateValue: value.toISOString() }
  if (typeof value === 'object' && value !== null) return value as ExcelCellInput
  return String(value ?? '')
}

function coerceSpreadsheetTextCell(value: string): ExcelCellInput {
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true'
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

// ─── Formatting helpers ─────────────────────────────────────────────────────────

function normalizeSheetName(name: string, index: number): string {
  return (name.replaceAll(/[*?:/\\[\]]/g, '-').trim() || `Sheet ${index + 1}`).slice(0, 31)
}

function toArgbColor(hex: string): string {
  return hex.length === 6 ? `FF${hex.toUpperCase()}` : hex.toUpperCase()
}

function applyExcelFont(target: { font?: object }, font?: ExcelFont): void {
  if (!font) return
  target.font = { name: font.name, size: font.size, bold: font.bold, italic: font.italic, underline: font.underline, strike: font.strike, color: font.color ? { argb: toArgbColor(font.color) } : undefined }
}

function applyExcelFill(target: { fill?: object }, fill?: ExcelFill): void {
  if (!fill) return
  if (fill.type === 'gradient') {
    target.fill = { type: 'gradient', gradient: fill.gradient ?? 'angle', degree: fill.degree ?? 0, stops: fill.stops?.map((s) => ({ position: s.position, color: { argb: toArgbColor(s.color) } })) ?? [] }
  } else {
    target.fill = { type: 'pattern', pattern: (fill as { type: 'pattern'; pattern?: string }).pattern ?? 'solid', fgColor: (fill as { fgColor?: string }).fgColor ? { argb: toArgbColor((fill as { fgColor?: string }).fgColor!) } : undefined, bgColor: (fill as { bgColor?: string }).bgColor ? { argb: toArgbColor((fill as { bgColor?: string }).bgColor!) } : undefined }
  }
}

function applyExcelBorder(target: { border?: object }, border?: ExcelBorders): void {
  if (!border) return
  const side = (b?: ExcelBorderSide): object | undefined => b ? { style: b.style ?? 'thin', color: b.color ? { argb: toArgbColor(b.color) } : undefined } : undefined
  target.border = { top: side(border.top), left: side(border.left), bottom: side(border.bottom), right: side(border.right) }
}

function applyExcelAlignment(target: { alignment?: object }, alignment?: ExcelAlignment): void {
  if (!alignment) return
  target.alignment = alignment
}

type ExcelCellBuildResult = { excelValue: CellValue; cellStyle: object; rowHeight?: number; link?: { hyperlink: string; tooltip?: string }; colSpan?: number; rowSpan?: number }

function buildExcelCellValue(cell: ExcelCellInput): ExcelCellBuildResult {
  if (cell === null || typeof cell !== 'object') {
    if (typeof cell === 'string' && cell.startsWith('=') && cell.length > 1) return { excelValue: { formula: cell.slice(1) }, cellStyle: {} }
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
    excelValue = { richText: obj.richText.map((rt) => ({ text: rt.text, font: rt.font ? { name: rt.font.name, size: rt.font.size, bold: rt.font.bold, italic: rt.font.italic, color: rt.font.color ? { argb: toArgbColor(rt.font.color) } : undefined } : undefined })) }
  } else if (obj.formula) {
    excelValue = { formula: obj.formula }
  } else if (obj.dateValue) {
    excelValue = new Date(obj.dateValue)
  } else {
    excelValue = (obj.value ?? null) as CellValue
  }
  const link = obj.link ? { hyperlink: obj.link, tooltip: obj.tooltip } : undefined
  return { excelValue, cellStyle, rowHeight: obj.rowHeight, link, colSpan: obj.colSpan, rowSpan: obj.rowSpan }
}

function applyAutoWidths(sheet: ReturnType<Workbook['addWorksheet']>): void {
  sheet.columns.forEach((column) => {
    let maxLength = 10
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const text = typeof cell.value === 'object' && cell.value !== null && 'formula' in cell.value ? `=${String((cell.value as { formula: string }).formula)}` : String(cell.value ?? '')
      maxLength = Math.max(maxLength, Math.min(60, text.length + 2))
    })
    if (!column.width || column.width < maxLength) column.width = maxLength
  })
}

// ─── Tool definition ────────────────────────────────────────────────────────────

export const createSpreadsheet: VelaTool<CreateSpreadsheetInput> = {
  description: '生成 .xlsx Excel 工作簿。每个单元格可传对象格式，完整控制字体/填充/边框/数字格式/对齐/富文本/超链接/合并单元格/公式。支持多工作表、冻结行列、自定义列宽、Sheet 标签颜色。',
  schema: createSpreadsheetSchema as z.ZodType<CreateSpreadsheetInput>,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreateSpreadsheetInput, ctx: OfficeToolContext) => {
    const sheets = normalizeSpreadsheetSheets(input)
    if (!sheets.length) throw new AppError('VALIDATION', 'create_spreadsheet: sheets/content 为空或缺失。请传入结构化 sheets 数组，或传入 CSV/TSV/Markdown 表格字符串。')
    ctx.abortSignal.throwIfAborted()
    const authorization = await ctx.workspace.prepareMutationWorkspace({ cwd: input.cwd, operation: '生成 Excel 工作簿', targetPath: input.outputPath })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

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
          views: hasFreezeRows || hasFreezeCols ? [{ state: 'frozen', xSplit: hasFreezeCols ? freezeCols : 0, ySplit: hasFreezeRows ? freezeRows : 0 }] : undefined,
          properties: sheetInput.tabColor ? { tabColor: { argb: toArgbColor(sheetInput.tabColor) } } : undefined,
        })

        if (sheetInput.columns?.length) {
          sheet.columns = sheetInput.columns.map((col) => typeof col === 'string' ? { header: col } : { header: col.header, key: col.key, width: col.width, style: col.style as object })
        }

        for (const rowData of sheetInput.rows) {
          const excelRow = sheet.addRow([])
          let firstRowHeight: number | undefined
          const mergeOps: Array<{ startCol: number; colSpan: number; rowSpan: number; rowNum: number }> = []

          for (let colIdx = 0; colIdx < rowData.length; colIdx++) {
            const cellInput = rowData[colIdx]!
            const cell = excelRow.getCell(colIdx + 1)
            const { excelValue, cellStyle, rowHeight, link, colSpan, rowSpan } = buildExcelCellValue(cellInput)
            cell.value = excelValue
            if (link) cell.value = { text: String(excelValue ?? ''), hyperlink: link.hyperlink, tooltip: link.tooltip } as CellHyperlinkValue
            Object.assign(cell, cellStyle)
            if (rowHeight !== undefined && firstRowHeight === undefined) firstRowHeight = rowHeight
            if ((colSpan && colSpan > 1) || (rowSpan && rowSpan > 1)) mergeOps.push({ startCol: colIdx + 1, colSpan: colSpan ?? 1, rowSpan: rowSpan ?? 1, rowNum: excelRow.number })
          }

          if (firstRowHeight) excelRow.height = firstRowHeight
          for (const m of mergeOps) sheet.mergeCells(m.rowNum, m.startCol, m.rowNum + m.rowSpan - 1, m.startCol + m.colSpan - 1)
        }

        applyAutoWidths(sheet)
      }

      const buffer = await workbook.xlsx.writeBuffer()
      return writeOfficeBuffer(output, Buffer.from(buffer), 'xlsx')
    })
  },
}
