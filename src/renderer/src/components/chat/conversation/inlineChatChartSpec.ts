import { z } from 'zod'

import { Log } from '@velaros-ai/velaros/core'

const log = Log.tag('InlineChatChart')
const MaxChartSourceChars = 48_000
const MaxSeries = 8
const MaxCategories = 120
const MaxPoints = 240
const MaxSlices = 24
const Label = z.string().trim().min(1).max(120)

const ChartSchema = z.discriminatedUnion('type', [
  z
    .strictObject({
      type: z.enum(['bar', 'line']),
      title: Label.optional(),
      xLabel: Label.optional(),
      yLabel: Label.optional(),
      categories: z.array(Label).min(1).max(MaxCategories),
      series: z
        .array(
          z.strictObject({
            name: Label,
            values: z.array(z.number().nullable()).min(1).max(MaxCategories),
          })
        )
        .min(1)
        .max(MaxSeries),
    })
    .refine(({ categories, series }) =>
      series.every(({ values }) => values.length === categories.length)
    ),
  z
    .strictObject({
      type: z.literal('pie'),
      title: Label.optional(),
      slices: z
        .array(z.strictObject({ name: Label, value: z.number().min(0) }))
        .min(1)
        .max(MaxSlices),
    })
    .refine(({ slices }) => slices.some(({ value }) => value > 0)),
  z.strictObject({
    type: z.literal('scatter'),
    title: Label.optional(),
    xLabel: Label.optional(),
    yLabel: Label.optional(),
    series: z
      .array(
        z.strictObject({
          name: Label,
          values: z
            .array(z.tuple([z.number(), z.number()]))
            .min(1)
            .max(MaxPoints),
        })
      )
      .min(1)
      .max(MaxSeries),
  }),
])

export type InlineChatChartSpec = z.infer<typeof ChartSchema>

/** 模型只提供图表数据。渲染器自己组装 ECharts 选项。 */
export function parseInlineChatChart(source: string): Nullable<InlineChatChartSpec> {
  if (source.length > MaxChartSourceChars) return null
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    log.warn('聊天图表数据不是有效的 JSON')
    return null
  }
  const parsed = ChartSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}
