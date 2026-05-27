import { z } from 'zod'

import type { BrowserElementQueryResult, BrowserPageDiagnostics } from '@velaros/core/types'
import { buildBrowserScreenshotOptions } from '@velaros/core/utils/BrowserScreenshotPolicy'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import { requiredResultLimit } from '@velaros/core/utils/ToolInputBounds'

import { BrowserArtifactWriteCapability, BrowserObserveCapability } from './Capabilities'
import { requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

export const browserQueryElementsSchema = z.object({
  selector: z
    .string()
    .min(1)
    .max(1000)
    .describe(
      parameterDescription({
        description: 'CSS selector。',
        notes: ['例如 main article 或 [data-testid="price"]。'],
      })
    ),
  attributes: z
    .array(z.string().min(1).max(80))
    .max(20)
    .optional()
    .describe(
      parameterDescription({
        description: '要额外读取的属性名。',
        notes: ['省略时读取常用定位属性。'],
      })
    ),
  includeHtml: z.boolean().optional().describe(
    parameterDescription({
      description: '是否返回每个元素裁剪后的 outerHTML。',
    })
  ),
  limit: requiredResultLimit(100, '最多返回多少个匹配元素'),
  maxTextChars: z
    .number()
    .int()
    .positive()
    .max(20000)
    .optional()
    .describe(
      parameterDescription({
        description: '每个元素最多返回多少文本字符。',
        notes: ['默认 2000。'],
      })
    ),
  maxHtmlChars: z
    .number()
    .int()
    .positive()
    .max(50000)
    .optional()
    .describe(
      parameterDescription({
        description: '每个元素最多返回多少 HTML 字符。',
        usage: ['仅 includeHtml=true 时使用。'],
        notes: ['默认 5000。'],
      })
    ),
})

export type BrowserQueryElementsInput = z.infer<typeof browserQueryElementsSchema>

export const browserQueryElementsGuidedSchema = browserQueryElementsSchema.extend({
  limit: z
    .number()
    .int()
    .positive()
    .max(100)
    .optional()
    .describe(
      parameterDescription({
        description: '最多返回多少个匹配元素。',
        notes: ['默认 20。'],
      })
    ),
})

export type BrowserQueryElementsGuidedInput = z.infer<typeof browserQueryElementsGuidedSchema>

export function normalizeBrowserQueryElementsGuided(
  input: BrowserQueryElementsGuidedInput
): BrowserQueryElementsInput {
  return {
    ...input,
    limit: input.limit ?? 20,
  }
}

export const browserGetPageDiagnosticsSchema = z.object({
  limit: requiredResultLimit(300, '最多返回多少条诊断事件'),
  clear: z.boolean().optional().describe(
    parameterDescription({
      description: '读取后是否清空已缓存的诊断事件。',
    })
  ),
})

export type BrowserGetPageDiagnosticsInput = z.infer<typeof browserGetPageDiagnosticsSchema>

export const browserGetPageDiagnosticsGuidedSchema = browserGetPageDiagnosticsSchema.extend({
  limit: z
    .number()
    .int()
    .positive()
    .max(300)
    .optional()
    .describe(
      parameterDescription({
        description: '最多返回多少条诊断事件。',
        notes: ['默认 50。'],
      })
    ),
})

export type BrowserGetPageDiagnosticsGuidedInput = z.infer<typeof browserGetPageDiagnosticsGuidedSchema>

export function normalizeBrowserGetPageDiagnosticsGuided(
  input: BrowserGetPageDiagnosticsGuidedInput
): BrowserGetPageDiagnosticsInput {
  return {
    ...input,
    limit: input.limit ?? 50,
  }
}
