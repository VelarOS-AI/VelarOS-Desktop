import { lazy, type ReactElement, Suspense } from 'react'
import { DEFAULT_HTML_PREVIEW_HEIGHT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'

/**
 * T2 档的挂载点 —— **复用既有沙箱，不建第二份**（蓝图 §十 10.1 / W0 判决）。
 *
 * 沙箱本体是 `HtmlPreviewFrame`（`@velaros-ai/ui/conversation/html-preview`）：iframe +
 * blob URL + `sandbox="allow-scripts"`（无 `allow-same-origin`，因此是不透明源）+
 * IntersectionObserver 懒挂载 + `resolveHtmlArtifactFrameFit` 缩放。
 * **为什么不新建**：沙箱的安全面只能有一份——第二份意味着第二组逃逸面，且两份里最弱的那份
 * 决定实际水位（§8.4 收敛铁律在渲染层的同一句话）。
 *
 * 送 prompt 回传同理走既有通道：沙箱内 `postMessage(HTML_PREVIEW_MSG_SEND_PROMPT)` → 帧派发
 * `HTML_PREVIEW_PROMPT_EVENT` → `useWidgetPromptBridge` 落到 composer。W1 的 `send-prompt`
 * 意图用的也是这条路（10.10 判决五：发送边界唯一）。
 *
 * PERF GUARD：`HtmlPreviewFrame` 及其 html-artifacts 运行时是**重件**，一律 `lazy` 动态 import
 * 单独分 chunk（10.1 铁律 ②）——壳的首屏预算不该被没装的 mod 抵押。**禁止**改成静态 import。
 */
const LazyHtmlPreviewFrame = lazy(async () =>
  import('@velaros-ai/ui/conversation/html-preview').then((module) => ({
    default: module.HtmlPreviewFrame,
  }))
)

export interface ModSandboxFrameProps {
  html: string
  /** iframe 无障碍标题（用贡献的标题 / 工具名）。 */
  title: string
  /** 面板档铺满宿主；工具卡档按内容高度自适应。 */
  fillHost?: boolean
  initialHeight?: number
}

export function ModSandboxFrame({
  html,
  title,
  fillHost = false,
  initialHeight = DEFAULT_HTML_PREVIEW_HEIGHT,
}: ModSandboxFrameProps): ReactElement {
  return (
    <Suspense fallback={null}>
      <LazyHtmlPreviewFrame
        html={html}
        title={title}
        fillHost={fillHost}
        initialHeight={initialHeight}
        reloadKey={0}
      />
    </Suspense>
  )
}
