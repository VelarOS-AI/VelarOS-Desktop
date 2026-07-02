import type { PromptSegmentDefinition } from '../registry'

import { PromptSegmentPriority, type RuntimePromptSnapshot } from './shared'

/** 项目操作提醒的最小次数阈值；低于该值不提示，避免 dynamic 层小步变化打破缓存。 */
const BrowserModeProjectActivityNudgeThreshold = 5

/** 把项目操作次数向下取整到 5 的倍数，减少 dynamic system 层的逐轮抖动。 */
function quantizeBrowserModeProjectActivityCount(count: number): number {
  return (
    Math.floor(count / BrowserModeProjectActivityNudgeThreshold) *
    BrowserModeProjectActivityNudgeThreshold
  )
}

/** 提取站点 host：同站导航期间保持稳定，避免完整 URL 逐轮变化污染 dynamic 层。 */
function describeBrowserSiteHost(url: Nullable<string>): Nullable<string> {
  if (!url) return null
  if (!URL.canParse(url)) return url

  return new URL(url).host || url
}

export function createBrowserRuntimePromptSegments(
  snapshot: RuntimePromptSnapshot
): PromptSegmentDefinition[] {
  return [
    {
      id: 'runtime.browser-intent',
      label: 'Browser Intent',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 5,
      when: () => !!snapshot.browserIntentHint,
      render: () => {
        const hint = snapshot.browserIntentHint
        if (!hint) return null

        const lines = ['浏览器路由提示：', `- 触发原因：${hint.reason}`]
        if (hint.targetUrl) {
          lines.push(`- 目标网站：${hint.targetUrl}`)
        }

        switch (hint.action) {
          case 'request-browser-plugin':
            lines.push(
              '- 需要检查网页时以内部浏览器为目标；浏览器是独立工作区，当前工作区不直接暴露浏览器工具。',
              '- 用 dispatch_agent(target:{kind:"browser"}) 派浏览器子 agent 去目标网站执行（侧边栏后台，无需用户批准）：进入后第一步 enter_browser_site，再 inspect/screenshot/受控页面动作。系统不支持 agent 主动切换工作区，需要用户操作浏览器工作区请由用户手动切换。'
            )
            break
          case 'enter-site':
            lines.push(
              '- 不要默认在外部系统浏览器打开 URL；优先使用内部浏览器站点会话。',
              '- 使用内部浏览器站点会话；进入后按需检查页面、保存页面状态，或执行受控页面动作。'
            )
            break
          case 'use-current-site':
            lines.push('- 用户像是在指挥当前网页；优先使用当前浏览器上下文和浏览器能力。')
            if (hint.targetUrl) {
              lines.push('- 当前浏览器已在同站点；确需导航时再切到目标 URL。')
            }
            break
          case 'ask-for-target':
            lines.push('- 网页意图存在但目标 URL 不明确；上下文无法判断时，简短询问 URL。')
            break
        }

        return lines.join('\n')
      },
    },
    {
      id: 'runtime.browser',
      label: 'Browser Runtime',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 10,
      when: () => snapshot.browserModeActive,
      // 注意：这里只放低频变化的事实（站点 host、工区路径、行为约定）。
      // 实时 URL/标题/pending 事件走最新 user 消息附带的 turn 上下文块，导航后的
      // 变化由工具结果承载——system prompt 每轮变化会打破整段历史的前缀缓存。
      render: () =>
        [
          '浏览器运行态：',
          `- 当前站点：${describeBrowserSiteHost(snapshot.browserUrl) ?? '未知'}（发消息时的实时页面状态见最新用户消息附带的 browser-workspace-context 块；导航后以工具结果为准）`,
          `- 当前网站工区：${snapshot.browserWorkspaceRoot ?? '未知'}`,
          '- 网站工区只供浏览器能力访问；页面稳定后保存状态和可复用流程；执行前先预演，再执行受控动作。',
          isPresent(snapshot.browserModeProjectActivityCount) &&
          snapshot.browserModeProjectActivityCount >= BrowserModeProjectActivityNudgeThreshold
            ? `- 当前已在浏览器工作区外持续执行了 ${quantizeBrowserModeProjectActivityCount(snapshot.browserModeProjectActivityCount)}+ 次项目操作；如果不再需要浏览器能力，请用户切回当前绑定项目空间。`
            : null,
        ]
          .filter(Boolean)
          .join('\n'),
    },
    {
      id: 'runtime.browser-control-mode',
      label: 'Browser Control Mode',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 11,
      when: () => snapshot.browserModeActive,
      render: () =>
        (snapshot.browserControlMode ?? 'code-first') === 'screen-first'
          ? [
              '浏览器行为模式：屏幕驱动优先。',
              '- 优先基于页面截图、可见状态、鼠标轨迹和键盘/坐标动作判断下一步。',
              '- 浏览器步骤完成后，系统会等待页面加载、网络空闲和 DOM/layout 连续稳定；只有截图 diff 显示页面实际变化时，才把自动截图随工具结果带给下一步模型。',
              '- 自动截图会保留本地高清未标注 PNG 给用户预览；给模型发送的是单独压缩的模型图，可能带“用户当前可视区域/屏幕外区域”标注，不会污染本地原图。',
              '- 自动截图默认覆盖完整页面可渲染范围；工具结果包含 capture、modelImage.coordinateMap、diff、viewport/scroll/zoom/cursor、稳定性和近期浏览器事件。若需根据模型图点击，先用 coordinateMap 把模型图像素换算为 page CSS 坐标，再减去 visibleViewport.x/y 得到 browser_act action=click_coordinates 所需的 viewport 坐标。',
              '- 请直接理解截图内容，不要依赖自动元素识别。',
              '- 如果自动截图高置信检测到登录、验证码或会话过期页面，系统会先弹出阻塞操作卡让用户在浏览器内完成登录；用户确认后会重新等待页面稳定并截图，再继续给模型下一步。',
              '- 下载、新窗口、权限请求和 JS 弹窗会进入 browser_get_page_diagnostics 事件流；看到 pending 事件时先用 browser_list_pending_events，再用 browser_handle_dialog / browser_handle_download / browser_handle_permission 处理，然后继续页面操作。',
              '- 直接保存页面图片/视频：browser_list_media_sources（或 browser_evaluate_script preset=media_sources）找 http(s) URL，再 browser_fetch_resource 写入 downloads/；仅页面主动触发的下载才走 browser_handle_download。',
              '- WYSIWYG 提取：browser_export_page 统一路由（content/screenshot/region/pdf/media/resources/table/snapshot）；结构化正文/表格/列表用 browser_extract；区域截图 browser_capture_region；资源清单 browser_list_page_resources。',
              '- 限制：blob:/DRM/m3u8/canvas/跨域 iframe 不可直接提取；懒加载内容先 browser_act action=scroll。',
              '- selector 未命中时优先 browser_query_elements 刷新 target；click 可自动尝试坐标恢复，仍失败则截图标注后 browser_act action=click_coordinates。',
              '- 只有需要归档、对比或用户明确要截图文件时，才额外调用 browser_capture_screenshot。',
            ].join('\n')
          : [
              '浏览器行为模式：代码驱动优先。',
              '- 优先使用 DOM 检查、选择器、元素 target、页面状态和结构化浏览器动作，减少视觉 token 成本。',
              '- 此模式不会在每次浏览器操作后自动截图；只有明确需要视觉判断、用户要求截图或结构化方式失败时，才调用截图/屏幕工具。',
              '- 当 DOM/selector/target 不可靠、页面遮挡、canvas/自定义控件、拖拽/hover 等结构化方式处理不了时，再切到截图、鼠标、键盘和视觉操作。',
              '- 阻塞事件（dialog/download/permission）pending 时用 browser_list_pending_events + browser_handle_*；selector 未命中时先 browser_query_elements，click 可走坐标恢复链。',
              '- 保存页面媒体：browser_list_media_sources → browser_fetch_resource（downloads/）；被动下载事件仍用 browser_handle_download。',
              '- WYSIWYG 提取：browser_export_page、browser_extract、browser_capture_region 或 browser_list_page_resources；blob/DRM/m3u8/跨域 iframe 除外。',
            ].join('\n'),
    },
    {
      id: 'runtime.browser-assets',
      label: 'Browser Workspace Assets',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 15,
      when: () => !!snapshot.browserAssetSummary,
      render: () => {
        const summary = snapshot.browserAssetSummary
        if (!summary) return null

        const lines = [
          '当前网站已有可复用产物：',
          `- 站点：${describeBrowserSiteHost(summary.siteUrl) ?? summary.siteUrl}`,
          `- 网站工区：${summary.workspaceRoot}`,
          '- 优先复用这些路径；执行已有流程前先读取并预演。',
        ]
        summary.groups.forEach((group) => {
          lines.push(`- ${group.label}：${group.paths.join(' | ')}`)
        })

        return lines.join('\n')
      },
    },
  ]
}
