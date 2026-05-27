/**
 * previewTool.ts
 *
 * Office 文档解析与 HTML 预览工具。
 * Word 预览委托给成熟的 mammoth（docx → semantic HTML），PPTX/XLSX 则读取 OOXML/ExcelJS
 * 生成结构摘要，给模型和浏览器预览使用。
 */
import { readFile } from 'node:fs/promises'

import { type CellValue, Workbook } from 'exceljs'
import JSZip from 'jszip'
import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  buildMissingSystemToolResult,
  buildWorkspaceMutationSkippedResult,
  cleanupNormalizedWordInput,
  createBrowserOnlineAlternative,
  createCommandFailureResult,
  extname,
  getFileStats,
  type NormalizedWordInput,
  normalizeWordInputToDocx,
  OfficeDocumentProcessCapability,
  type OfficeToolContext,
  outputPathSchema,
  prepareOfficeOutputPath,
  requireFromOfficeModule,
  resolveLibreOfficeCommand,
  resolveOfficeInputPathWithExtensions,
  rm,
  runWithDirectory,
  toolRequiresWorkspace,
  type VelaTool,
  writeFile,
} from './officeShared'

type OfficePreviewKind = 'docx' | 'pptx' | 'xlsx'

export type PreviewOfficeDocumentInput = {
  cwd?: string
  inputPath: string
  outputPath?: string
  overwrite?: boolean
  maxItems?: number
  autoRefresh?: boolean
}

type MammothMessage = {
  type: string
  message: string
}

type MammothModule = {
  convertToHtml: (
    input: { path: string },
    options?: Record<string, unknown>
  ) => Promise<{ value: string; messages: MammothMessage[] }>
}

type PreviewOutlineItem = {
  level?: number
  title: string
}

type PreviewSlide = {
  index: number
  title: string
  bullets: string[]
}

type PreviewSheet = {
  name: string
  rowCount: number
  columnCount: number
  rows: string[][]
}

type ParsedOfficePreview = {
  kind: OfficePreviewKind
  title: string
  summary: Record<string, unknown>
  htmlBody: string
  outline?: PreviewOutlineItem[]
  slides?: PreviewSlide[]
  sheets?: PreviewSheet[]
  messages?: MammothMessage[]
}

const previewOfficeDocumentSchema = z.object({
  cwd: z.string().optional(),
  inputPath: z
    .string()
    .min(1)
    .max(1200)
    .describe('输入 Office 文件路径，支持 .docx/.doc/.pptx/.xlsx，路径可相对当前工作区'),
  outputPath: outputPathSchema
    .optional()
    .describe('可选 HTML 预览输出路径；无扩展名时自动补齐 .html'),
  overwrite: z.boolean().optional(),
  maxItems: z.number().int().min(1).max(200).optional(),
  autoRefresh: z
    .boolean()
    .optional()
    .describe('生成 HTML 预览时是否加入自动刷新脚本，便于浏览器中查看最新预览'),
})

const mammoth = requireFromOfficeModule('mammoth') as MammothModule

export const previewOfficeDocument: VelaTool<PreviewOfficeDocumentInput> = {
  description: toolDescription({
    categoryId: 'office',
    description:
      '解析 Office 文档并可生成浏览器 HTML 预览。支持 .docx/.doc/.pptx/.xlsx；.doc 会先用 LibreOffice 在临时目录转为 .docx，再用 mammoth/OOXML/ExcelJS 解析。适合生成文档后做结构检查、摘要预览和浏览器实时预览。',
  }),
  schema: previewOfficeDocumentSchema,
  permissions: ['fs:read', 'fs:write', 'process:exec'],
  capabilities: OfficeDocumentProcessCapability,
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: (input) => !input.outputPath,
  execute: async (input: PreviewOfficeDocumentInput, ctx: OfficeToolContext) => {
    ctx.abortSignal.throwIfAborted()

    if (input.outputPath) {
      const authorization = await ctx.workspace.prepareMutationWorkspace({
        cwd: input.cwd,
        operation: '生成 Office HTML 预览',
        targetPath: input.outputPath,
      })
      if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)
    }

    return runWithDirectory(ctx, input.cwd, async () => {
      const inputPath = await resolveOfficeInputPathWithExtensions(ctx, input.inputPath, [
        '.docx',
        '.doc',
        '.pptx',
        '.xlsx',
      ])
      const normalized = await normalizePreviewInput(ctx, inputPath)
      if (!normalized.success) return normalized.result

      try {
        const parsed = await parseOfficePreview(
          normalized.path,
          normalized.kind,
          input.maxItems ?? 80
        )
        const html = buildOfficePreviewHtml({
          parsed,
          inputPath,
          normalizedInput: toNullable(normalized.wordInput),
          autoRefresh: input.autoRefresh ?? true,
        })
        const output = input.outputPath
          ? await writePreviewHtml(ctx, input.outputPath, html, input.overwrite)
          : null

        return {
          changed: !!output?.changed,
          inputPath,
          kind: normalized.kind,
          normalizedInput: normalized.wordInput
            ? {
                originalPath: normalized.wordInput.originalPath,
                sourceExtension: normalized.wordInput.sourceExtension,
                convertedFromLegacyDoc: normalized.wordInput.convertedFromLegacyDoc,
                intermediateFormat: 'docx',
                converter: toNullable(normalized.wordInput.converter),
              }
            : null,
          preview: {
            title: parsed.title,
            summary: parsed.summary,
            outline: parsed.outline,
            slides: parsed.slides,
            sheets: parsed.sheets,
            messages: parsed.messages,
          },
          htmlPreview: output,
        }
      } finally {
        if (normalized.wordInput) await cleanupNormalizedWordInput(normalized.wordInput)
      }
    })
  },
}

async function normalizePreviewInput(
  ctx: OfficeToolContext,
  inputPath: string
): Promise<
  | { success: true; path: string; kind: OfficePreviewKind; wordInput?: NormalizedWordInput }
  | { success: false; result: Record<string, unknown> }
> {
  const extension = extname(inputPath).toLowerCase()
  if (extension === '.pptx') return { success: true, path: inputPath, kind: 'pptx' }
  if (extension === '.xlsx') return { success: true, path: inputPath, kind: 'xlsx' }
  if (extension === '.docx') {
    return {
      success: true,
      path: inputPath,
      kind: 'docx',
      wordInput: {
        path: inputPath,
        originalPath: inputPath,
        sourceExtension: '.docx',
        convertedFromLegacyDoc: false,
        tempDir: null,
      },
    }
  }

  const libreOffice = await resolveLibreOfficeCommand(ctx)
  if (!libreOffice) {
    return {
      success: false,
      result: buildMissingSystemToolResult({
        ctx,
        command: 'soffice',
        reason: '需要使用 LibreOffice headless 将旧版 .doc 转换为 .docx 后再解析预览。',
        message: '当前 shell 未找到 soffice/libreoffice，暂时无法预览旧版 .doc 文档。',
        alternatives: [
          createBrowserOnlineAlternative({
            zhDescription:
              '不安装本机 LibreOffice，改用 Browser Use 打开在线 DOC 转 DOCX/预览服务；上传本地文件前会先确认目标网站和隐私风险。',
            enDescription:
              'Skip local LibreOffice and use Browser Use with an online DOC-to-DOCX or preview service; confirm the target site and privacy risk before uploading files.',
            zhDraft:
              '我暂时不安装 LibreOffice。请改用 Browser Use 的线上流程继续刚才的 DOC 预览任务；如果需要上传本地 Word 文件到第三方网站，请先告诉我目标网站和隐私风险，等我确认后再操作。',
            enDraft:
              'I do not want to install LibreOffice right now. Please use the Browser Use online workflow for the previous DOC preview task. If you need to upload my local Word file to a third-party site, tell me the target site and privacy risk first and wait for confirmation.',
          }),
        ],
      }),
    }
  }

  const normalized = await normalizeWordInputToDocx({
    ctx,
    inputPath,
    libreOffice,
    timeoutMs: 180_000,
  })
  if (!normalized.success) {
    if (normalized.tempDir) {
      await cleanupTempDir(normalized.tempDir)
    }
    return {
      success: false,
      result: createCommandFailureResult({
        outputPath: inputPath,
        kind: 'docx',
        operation: 'DOC 转 DOCX 预处理',
        commandResult: normalized.commandResult,
      }),
    }
  }

  return {
    success: true,
    path: normalized.input.path,
    kind: 'docx',
    wordInput: normalized.input,
  }
}

async function parseOfficePreview(
  inputPath: string,
  kind: OfficePreviewKind,
  maxItems: number
): Promise<ParsedOfficePreview> {
  switch (kind) {
    case 'docx':
      return parseDocxPreview(inputPath, maxItems)
    case 'pptx':
      return parsePptxPreview(inputPath, maxItems)
    case 'xlsx':
      return parseXlsxPreview(inputPath, maxItems)
  }
}

async function parseDocxPreview(inputPath: string, maxItems: number): Promise<ParsedOfficePreview> {
  const conversion = await mammoth.convertToHtml(
    { path: inputPath },
    {
      includeDefaultStyleMap: true,
      styleMap: [
        "p[style-name='Title'] => h1:fresh",
        "p[style-name='Subtitle'] => p.subtitle:fresh",
        "p[style-name='Abstract'] => section.abstract > p:fresh",
      ],
    }
  )
  const htmlBody = sanitizePreviewHtml(conversion.value)
  const outline = extractHeadingOutline(htmlBody).slice(0, maxItems)
  const paragraphs = extractHtmlTagText(htmlBody, 'p').filter(Boolean)
  const zip = await JSZip.loadAsync(await readFile(inputPath))
  const documentXml = await zip.file('word/document.xml')?.async('string')
  const tableCount = documentXml ? countMatches(documentXml, /<w:tbl[\s>]/g) : 0
  const imageCount = zip.file(/^word\/media\//).length

  return {
    kind: 'docx',
    title: outline[0]?.title ?? paragraphs[0]?.slice(0, 80) ?? 'Word Document',
    summary: {
      headings: outline.length,
      paragraphs: paragraphs.length,
      tables: tableCount,
      images: imageCount,
      messages: conversion.messages.length,
    },
    outline,
    htmlBody,
    messages: conversion.messages,
  }
}

async function parsePptxPreview(inputPath: string, maxItems: number): Promise<ParsedOfficePreview> {
  const zip = await JSZip.loadAsync(await readFile(inputPath))
  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort(compareOfficeXmlPartNames)
    .slice(0, maxItems)

  const slides: PreviewSlide[] = []
  for (const [index, fileName] of slideFiles.entries()) {
    const xml = await zip.file(fileName)?.async('string')
    const texts = xml ? extractDrawingText(xml).filter(Boolean) : []
    slides.push({
      index: index + 1,
      title: texts[0] ?? `Slide ${index + 1}`,
      bullets: texts.slice(1, 8),
    })
  }

  const chartCount = zip.file(/^ppt\/charts\/chart\d+\.xml$/).length
  const imageCount = zip.file(/^ppt\/media\//).length
  const htmlBody = [
    '<div class="slide-grid">',
    ...slides.map((slide) => buildSlidePreviewHtml(slide)),
    '</div>',
  ].join('\n')

  return {
    kind: 'pptx',
    title: slides[0]?.title ?? 'Presentation',
    summary: {
      slides: slides.length,
      charts: chartCount,
      images: imageCount,
    },
    slides,
    htmlBody,
  }
}

async function parseXlsxPreview(inputPath: string, maxItems: number): Promise<ParsedOfficePreview> {
  const workbook = new Workbook()
  await workbook.xlsx.readFile(inputPath)
  const sheets: PreviewSheet[] = []
  const maxSheets = Math.min(workbook.worksheets.length, maxItems)

  for (const worksheet of workbook.worksheets.slice(0, maxSheets)) {
    const rows: string[][] = []
    const rowLimit = Math.min(worksheet.rowCount, 18)
    const columnLimit = Math.min(worksheet.columnCount, 10)
    for (let rowIndex = 1; rowIndex <= rowLimit; rowIndex++) {
      const row = worksheet.getRow(rowIndex)
      const values: string[] = []
      for (let columnIndex = 1; columnIndex <= columnLimit; columnIndex++) {
        values.push(cellValueToText(row.getCell(columnIndex).value))
      }
      rows.push(values)
    }
    sheets.push({
      name: worksheet.name,
      rowCount: worksheet.rowCount,
      columnCount: worksheet.columnCount,
      rows,
    })
  }

  const htmlBody = sheets.map((sheet) => buildSheetPreviewHtml(sheet)).join('\n')
  return {
    kind: 'xlsx',
    title: workbook.title || sheets[0]?.name || 'Workbook',
    summary: {
      sheets: workbook.worksheets.length,
      previewedSheets: sheets.length,
    },
    sheets,
    htmlBody,
  }
}

async function writePreviewHtml(
  ctx: OfficeToolContext,
  outputPath: string,
  html: string,
  overwrite?: boolean
): Promise<{ path: string; bytes: number; created: boolean; changed: true; kind: 'html' }> {
  const prepared = await prepareOfficeOutputPath(ctx, outputPath, '.html', overwrite)
  await writeFile(prepared.path, html, 'utf8')
  const stats = await getFileStats(prepared.path)
  return {
    path: prepared.path,
    bytes: stats ? Number(stats.size) : Buffer.byteLength(html),
    created: prepared.created,
    changed: true,
    kind: 'html',
  }
}

function buildOfficePreviewHtml(input: {
  parsed: ParsedOfficePreview
  inputPath: string
  normalizedInput: Nullable<NormalizedWordInput>
  autoRefresh: boolean
}): string {
  const normalizedNotice = input.normalizedInput?.convertedFromLegacyDoc
    ? `<p class="notice">Legacy .doc was normalized to .docx for parsing with ${escapeHtml(
        input.normalizedInput.converter ?? 'LibreOffice'
      )}.</p>`
    : ''
  const autoRefreshScript = input.autoRefresh
    ? `<script>setInterval(function(){ if(!document.hidden) location.reload(); }, 5000);</script>`
    : ''

  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(input.parsed.title)} · Office Preview</title>`,
    '<style>',
    buildPreviewCss(),
    '</style>',
    '</head>',
    '<body>',
    '<main class="page">',
    '<header class="preview-header">',
    `<p class="eyebrow">${escapeHtml(input.parsed.kind.toUpperCase())} preview</p>`,
    `<h1>${escapeHtml(input.parsed.title)}</h1>`,
    `<p class="path">${escapeHtml(input.inputPath)}</p>`,
    normalizedNotice,
    buildSummaryHtml(input.parsed.summary),
    '</header>',
    '<section class="document-surface">',
    input.parsed.htmlBody || '<p>No previewable content found.</p>',
    '</section>',
    '</main>',
    autoRefreshScript,
    '</body>',
    '</html>',
  ].join('\n')
}

function buildPreviewCss(): string {
  return `
:root {
  color-scheme: light;
  --paper: #ffffff;
  --ink: #172033;
  --muted: #667085;
  --line: #d8dee8;
  --soft: #f4f7fb;
  --accent: #286f6c;
  --accent-2: #8c4a2f;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: #eef2f6;
  color: var(--ink);
  font-family: Inter, "Aptos", "Segoe UI", system-ui, sans-serif;
  line-height: 1.55;
}
.page { max-width: 1120px; margin: 0 auto; padding: 32px 20px 56px; }
.preview-header {
  border-bottom: 1px solid var(--line);
  margin-bottom: 24px;
  padding-bottom: 18px;
}
.eyebrow {
  color: var(--accent);
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0;
  margin: 0 0 8px;
  text-transform: uppercase;
}
h1 { font-size: 34px; line-height: 1.16; margin: 0 0 8px; }
h2 { font-size: 24px; margin: 28px 0 10px; }
h3 { font-size: 19px; margin: 22px 0 8px; }
.path, .notice { color: var(--muted); font-size: 13px; margin: 4px 0; overflow-wrap: anywhere; }
.notice { color: var(--accent-2); }
.summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
}
.summary span {
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--soft);
  color: #344054;
  font-size: 12px;
  padding: 5px 8px;
}
.document-surface {
  background: var(--paper);
  border: 1px solid var(--line);
  border-radius: 8px;
  box-shadow: 0 16px 36px rgba(23, 32, 51, 0.08);
  padding: 34px;
}
.document-surface p { margin: 0 0 12px; }
.document-surface table {
  width: 100%;
  border-collapse: collapse;
  margin: 14px 0 22px;
  font-size: 14px;
}
.document-surface th, .document-surface td {
  border: 1px solid var(--line);
  padding: 8px 10px;
  text-align: left;
  vertical-align: top;
}
.document-surface th { background: var(--soft); font-weight: 700; }
.slide-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 16px;
}
.slide-preview {
  aspect-ratio: 16 / 9;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: linear-gradient(135deg, #ffffff 0%, #f7fafc 100%);
  padding: 18px;
  overflow: hidden;
}
.slide-preview .slide-number { color: var(--accent); font-size: 12px; font-weight: 700; }
.slide-preview h2 { font-size: 20px; margin: 8px 0 10px; }
.slide-preview ul { margin: 0; padding-left: 18px; color: #344054; }
.sheet-preview { margin-bottom: 30px; }
@media (max-width: 720px) {
  .page { padding: 20px 12px 36px; }
  .document-surface { padding: 20px 14px; }
  h1 { font-size: 27px; }
}
`
}

function buildSummaryHtml(summary: Record<string, unknown>): string {
  const items = Object.entries(summary)
    .filter(([, value]) => isPresent(value))
    .map(
      ([key, value]) => `<span>${escapeHtml(humanizeKey(key))}: ${escapeHtml(String(value))}</span>`
    )
    .join('')
  return items ? `<div class="summary">${items}</div>` : ''
}

function buildSlidePreviewHtml(slide: PreviewSlide): string {
  return [
    '<article class="slide-preview">',
    `<div class="slide-number">Slide ${slide.index}</div>`,
    `<h2>${escapeHtml(slide.title)}</h2>`,
    !slide.bullets.isEmpty
      ? `<ul>${slide.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '',
    '</article>',
  ].join('\n')
}

function buildSheetPreviewHtml(sheet: PreviewSheet): string {
  return [
    '<section class="sheet-preview">',
    `<h2>${escapeHtml(sheet.name)}</h2>`,
    `<p class="path">${sheet.rowCount} rows · ${sheet.columnCount} columns</p>`,
    '<table>',
    '<tbody>',
    ...sheet.rows.map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(truncateText(cell, 120))}</td>`).join('')}</tr>`
    ),
    '</tbody>',
    '</table>',
    '</section>',
  ].join('\n')
}

function extractHeadingOutline(html: string): PreviewOutlineItem[] {
  return [...html.matchAll(/<h([1-6])(?:\s[^>]*)?>([\s\S]*?)<\/h\1>/gi)].map((match) => ({
    level: Number(match[1]),
    title: htmlToText(match[2] ?? '').trim(),
  }))
}

function extractHtmlTagText(html: string, tagName: string): string[] {
  const expression = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi')
  return [...html.matchAll(expression)].map((match) => htmlToText(match[1] ?? '').trim())
}

function extractDrawingText(xml: string): string[] {
  return [...xml.matchAll(/<a:t(?:\s[^>]*)?>([\s\S]*?)<\/a:t>/g)].map((match) =>
    decodeXmlText(match[1] ?? '').trim()
  )
}

function cellValueToText(value: CellValue): string {
  if (!isPresent(value) || !isPresent(value)) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (!isObject(value)) return String(value)
  if ('text' in value && isString(value.text)) return value.text
  if ('result' in value && isPresent(value.result)) return cellValueToText(value.result)
  if ('formula' in value && isString(value.formula)) return `=${value.formula}`
  if ('richText' in value && isArray(value.richText)) {
    return value.richText.map((part) => String(part.text ?? '')).join('')
  }
  return JSON.stringify(value)
}

function compareOfficeXmlPartNames(a: string, b: string): number {
  return getOfficePartNumber(a) - getOfficePartNumber(b)
}

function getOfficePartNumber(name: string): number {
  return Number(name.match(/(\d+)\.xml$/)?.[1] ?? 0)
}

function sanitizePreviewHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+="[^"]*"/gi, '')
    .replace(/\son\w+='[^']*'/gi, '')
    .replace(/href\s*=\s*(['"])\s*javascript:[\s\S]*?\1/gi, 'href="#"')
}

function htmlToText(html: string): string {
  return decodeHtmlText(html.replace(/<[^>]*>/g, ' '))
}

function decodeXmlText(text: string): string {
  return decodeHtmlText(text)
}

function decodeHtmlText(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16)))
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function truncateText(text: string, maxLength: number): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

function countMatches(text: string, expression: RegExp): number {
  return [...text.matchAll(expression)].length
}

function humanizeKey(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (first) => first.toUpperCase())
}

async function cleanupTempDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true }).catch(() => undefined)
}
