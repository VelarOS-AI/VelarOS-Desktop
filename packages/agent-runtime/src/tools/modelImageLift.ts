import { isBlank } from '@velaros/core'
import { isRecord } from '@velaros/core/utils/unknownJsonRecord'

import type { ToolResult } from './Executor'

/**
 * 通用「模型可见图片」提升。
 *
 * 约定：任何工具只要在返回结果里带上 `modelImage: { data, mediaType }`，就会被提升成
 * 模型可见的图片内容块，并从文本结果里剥离（避免把巨大的 base64 当文本塞进上下文）。
 *
 * browser 工具的截图由 BrowserToolResultEnhancer 单独附带（带 artifact），此处遇到
 * 已有 modelImage 的结果会原样返回，不重复处理；其它能力（如 Computer Use 桌面截图）
 * 走这条通用路径即可，无需各自写一个 enhancer。
 */
export function liftGenericModelImage(result: ToolResult, rawOutput: unknown): ToolResult {
  if (result.modelImage) return result
  if (!isRecord(rawOutput)) return result

  const candidate = rawOutput.modelImage
  if (!isRecord(candidate)) return result

  const data = candidate.data
  const mediaType = candidate.mediaType
  if (typeof data !== 'string' || isBlank(data)) return result
  if (mediaType !== 'image/png' && mediaType !== 'image/jpeg') return result

  // 把 modelImage 从文本面结果里剥掉，只保留元数据；图片走 image 内容块。
  const { modelImage: _omitted, ...rest } = rawOutput
  return { ...result, result: rest, modelImage: { data, mediaType } }
}
