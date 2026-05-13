/**
 * presentationTool.ts
 *
 * PowerPoint (.pptx) 演示文稿生成工具。
 * 依赖：officeShared（共享类型 + 路径辅助）
 */

import PptxGenJS from 'pptxgenjs'
import { stat } from 'node:fs/promises'
import { z } from 'zod'
import { AppError } from '@velaros/core/error'
import {
  type OfficeToolContext,
  type OfficeOutput,
  type VelaTool,
  buildWorkspaceMutationSkippedResult,
  outputPathSchema,
  prepareOfficeOutputPath,
  runWithDirectory,
  toolRequiresWorkspace,
} from './officeShared'

// ─── Types ─────────────────────────────────────────────────────────────────────

/** PPT 富文本片段。 */
export type PptTextProps = {
  text: string
  options?: PptxGenJS.TextPropsOptions
}

/** 单个 PPT 元素，使用 pptxgenjs 的坐标和样式模型。 */
export type PptElement =
  | {
      kind: 'text'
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
      data: string
      type?: 'png' | 'jpeg' | 'gif' | 'svg' | 'bmp' | 'webp'
      x: number
      y: number
      w: number
      h: number
      options?: PptxGenJS.ImageProps
    }

/** 单页幻灯片输入。 */
export type PresentationSlideInput = {
  background?: { color?: string; path?: string; data?: string }
  elements: PptElement[]
  notes?: string
}

/** create_presentation 工具输入。 */
export type CreatePresentationInput = {
  cwd?: string
  outputPath: string
  title?: string
  author?: string
  layout?: 'LAYOUT_4x3' | 'LAYOUT_16x9' | 'LAYOUT_16x10' | 'LAYOUT_WIDE'
  rtlMode?: boolean
  theme?: PptxGenJS.ThemeProps
  slides?: PresentationSlideInput[] | string
  content?: string
  overwrite?: boolean
}

// ─── Zod schema ────────────────────────────────────────────────────────────────

/** PPT 富文本 schema。 */
const pptTextPropsSchema = z.object({
  text: z.string(),
  options: z.record(z.string(), z.any()).optional(),
})

/** 幻灯片元素 schema。 */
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

/** 支持结构化 slides 或直接传 Markdown/纯文本。 */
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

/** create_presentation 完整输入 schema。 */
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
    { path: ['slides'], message: 'slides 或 content 至少提供一个。' }
  )

// ─── Constants ─────────────────────────────────────────────────────────────────

const PresentationTextMaxCharsPerSlide = 2_800

// ─── Content normalization ──────────────────────────────────────────────────────

/** 将输入统一转成 PresentationSlideInput 列表。 */
function normalizePresentationSlides(input: CreatePresentationInput): PresentationSlideInput[] {
  if (Array.isArray(input.slides)) return input.slides
  const content = typeof input.slides === 'string' ? input.slides : input.content
  if (typeof content !== 'string') return []
  return parsePresentationContentToSlides(content, input.title)
}

/** 把 Markdown/纯文本拆成简单标题+正文幻灯片。 */
function parsePresentationContentToSlides(
  content: string,
  deckTitle?: string
): PresentationSlideInput[] {
  const sections = splitPresentationContent(content).slice(0, 200)
  return sections
    .map((section, index) => buildPresentationSlideFromLines(section, index, deckTitle))
    .filter((slide) => slide.elements.length > 0)
}

/** 按 Markdown 一级标题或 --- 分隔内容块。 */
function splitPresentationContent(content: string): string[][] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n')
  const sections: string[][] = []
  let current: string[] = []
  // flush 会跳过全空 section。
  const flush = (): void => {
    if (current.some((line) => line.trim())) sections.push(current)
    current = []
  }
  for (const line of lines) {
    const trimmed = line.trim()
    if (/^-{3,}$/.test(trimmed)) {
      flush()
      continue
    }
    // 新的一级标题会开启下一页。
    if (/^#\s+/.test(trimmed) && current.some((entry) => entry.trim())) flush()
    current.push(line)
  }
  flush()
  return sections
}

/** 将一个文本 section 转成默认版式幻灯片。 */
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
      // 第一条 heading 作为页标题，后续 heading 退化为正文行。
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
  // 自动模式限制单页正文长度，避免文字溢出幻灯片。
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

/** 将结构化元素添加到 pptxgenjs slide。 */
function addSlideElements(slide: PptxGenJS.Slide, elements: PptElement[]): void {
  for (const el of elements) {
    switch (el.kind) {
      case 'text': {
        // value 可以是普通字符串，也可以是 pptxgenjs rich text 数组。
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
      // 图片 data 使用 base64，并按 type 组装 data URI。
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

// ─── Tool definition ────────────────────────────────────────────────────────────

export const createPresentation: VelaTool<CreatePresentationInput> = {
  description:
    '生成 .pptx PowerPoint 演示文稿。每张幻灯片通过 elements[] 自由放置 text/table/shape/image 元素，完整控制 x/y/w/h 坐标及所有样式属性（字体/颜色/填充/边框/对齐等）。支持自定义布局、主题字体、RTL 模式。',
  schema: createPresentationSchema as z.ZodType<CreatePresentationInput>,
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input: CreatePresentationInput, ctx: OfficeToolContext) => {
    const slides = normalizePresentationSlides(input)
    if (!slides.length)
      throw new AppError(
        'VALIDATION',
        'create_presentation: slides/content 为空或缺失。请传入结构化 slides 数组，或传入 Markdown/纯文本字符串。'
      )
    ctx.abortSignal.throwIfAborted()
    // 写入 PPTX 前先请求工作区授权。
    const authorization = await ctx.workspace.prepareMutationWorkspace({
      cwd: input.cwd,
      operation: '生成 PowerPoint 演示文稿',
      targetPath: input.outputPath,
    })
    if (!authorization.approved) return buildWorkspaceMutationSkippedResult(authorization)

    return runWithDirectory(ctx, input.cwd, async () => {
      const output = await prepareOfficeOutputPath(ctx, input.outputPath, '.pptx', input.overwrite)
      const pptx = new PptxGenJS()
      // 基础文档属性和可选 layout/theme 都在创建后设置。
      pptx.layout = input.layout ?? 'LAYOUT_WIDE'
      pptx.author = input.author ?? 'VelarOS'
      pptx.company = 'VelarOS'
      pptx.title = input.title ?? output.path
      pptx.subject = input.title ?? 'Generated presentation'
      if (input.rtlMode !== undefined) pptx.rtlMode = input.rtlMode
      if (input.theme) pptx.theme = input.theme as PptxGenJS.ThemeProps

      for (const slideInput of slides) {
        const slide = pptx.addSlide()
        // 每页可独立设置背景、元素和 speaker notes。
        if (slideInput.background)
          slide.background = slideInput.background as PptxGenJS.BackgroundProps
        addSlideElements(slide, slideInput.elements)
        if (slideInput.notes) slide.addNotes(slideInput.notes)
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
