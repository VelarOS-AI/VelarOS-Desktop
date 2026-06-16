import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '@velaros/core/utils/ToolDescription'

import { ComputerObserveCapability } from './Capabilities'
import { requireComputerAvailable } from './Context'
import { defineComputerTool } from './Types'

/** Capture the primary display so the model can visually locate UI elements. */
const computerScreenshot = defineComputerTool<{
  targetWidth?: number
  targetHeight?: number
}>({
  name: 'computer_screenshot',
  role: 'inspect',
  summary: '截取桌面主屏幕，用于定位原生应用 UI。',
  suitable: ['执行桌面点击/输入前确认界面并获取坐标。'],
  forbidden: ['网页内容用 browser 工具，不要用桌面截图替代。'],
  usage: ['无需参数；可传 targetWidth/targetHeight 缩小。'],
  examples: [{}],
  notes: ['返回 base64 JPEG 与屏幕几何。'],
  schema: z.object({
    targetWidth: z
      .number()
      .int()
      .min(320)
      .max(3840)
      .optional()
      .describe(parameterDescription({ description: '可选：缩放后图像宽度。' })),
    targetHeight: z
      .number()
      .int()
      .min(240)
      .max(2160)
      .optional()
      .describe(parameterDescription({ description: '可选：缩放后图像高度。' })),
  }),
  permissions: ['screen:capture'],
  capabilities: ComputerObserveCapability,
  isConcurrencySafe: () => true,
  execute: async ({ targetWidth, targetHeight }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await requireComputerAvailable(ctx)
    return ctx.computer.screenshot({ targetWidth, targetHeight })
  },
})

/** Report the primary display's logical geometry. */
const computerScreenSize = defineComputerTool<Record<string, never>>({
  name: 'computer_screen_size',
  role: 'inspect',
  summary: '查询主屏幕逻辑尺寸与缩放。',
  suitable: ['点击前需要屏幕宽高、缩放或原点。'],
  forbidden: ['定位 UI 用 computer_screenshot，不要用它替代。'],
  usage: ['无需参数。'],
  examples: [{}],
  notes: ['返回逻辑宽高、scaleFactor 与原点。'],
  schema: z.object({}),
  permissions: ['screen:capture'],
  capabilities: ComputerObserveCapability,
  isConcurrencySafe: () => true,
  execute: async (_args, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await requireComputerAvailable(ctx)
    return ctx.computer.screenSize()
  },
})

const computerScreenTools = {
  computer_screenshot: computerScreenshot,
  computer_screen_size: computerScreenSize,
}
export { computerScreenTools }
