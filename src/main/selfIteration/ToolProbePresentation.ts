import type { SelfIterationToolProbeResult } from '@shared/types'

const OutputPreviewMaxChars = 2_000
const SystemPromptPreviewMaxChars = 4_000

function previewOutput(output: any): Nullable<string> {
  if (!isPresent(output)) {
    return null
  }

  const raw = isString(output) ? output : JSON.stringifyPretty(output)
  const text = raw.trim()
  if (text.isEmpty) {
    return null
  }

  return text.length > OutputPreviewMaxChars
    ? `${text.slice(0, OutputPreviewMaxChars)}\n...[truncated]`
    : text
}

function previewText(
  text: Nullable<string>,
  maxChars = SystemPromptPreviewMaxChars
): Nullable<string> {
  if (!text) {
    return null
  }

  const trimmed = text.trim()
  if (trimmed.isEmpty) {
    return null
  }

  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars)}\n...[truncated]` : trimmed
}

function buildToolProbeNextActions(
  status: SelfIterationToolProbeResult['status'],
  toolName: string,
  error: Nullable<string>
): string[] {
  switch (status) {
    case 'passed':
      return [
        `外部 AI 可以把 ${toolName} 标记为当前会话配置下可用，并继续用同一参数面排查内部 AI 的执行链路。`,
        '如需验证插件能力，请换用对应 pluginProfile 后再次 probe，而不是只看静态工具清单。',
      ]
    case 'blocked':
      return [
        '先确认本次 probe 是否确实需要高风险能力；需要时显式传入 full-access 权限配置和 allowHighRisk。',
        `修复内部 AI 前，外部 AI 应先把 ${toolName} 的可见性、插件配置或权限边界调整到可执行状态。`,
      ]
    default:
      break
  }

  return [
    `根据 ${toolName} 的真实错误修复工具参数、插件上下文或底层实现，再重新运行同一 probe。`,
    error ? `当前失败原因：${error}` : '当前失败没有返回可读错误，请查看主进程日志或工具输出预览。',
  ]
}

export { buildToolProbeNextActions, previewOutput, previewText }
