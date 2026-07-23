import { isPresent } from '@velaros/core'

import type { PromptSegmentDefinition } from '../registry'

import { hasRuntimeTool, PromptSegmentPriority, type RuntimePromptSnapshot } from './shared'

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
            if (snapshot.agentSurfaceId === 'workbench-ai') {
              lines.push(
                '- 需要检查网页时以 Workbench 内部浏览器为目标；浏览器是独立工作区，当前 Project 身份不直接暴露浏览器工具。',
                hint.targetUrl
                  ? '- 调用 workbench_switch_workspace(space="browser", url=上方目标网站) 切换当前唯一身份；下一轮再用 inspect/screenshot/受控页面动作。'
                  : '- 先确认目标 URL，再调用 workbench_switch_workspace(space="browser", url=目标网站) 切换当前唯一身份；下一轮再用浏览器动作。'
              )
            } else {
              lines.push(
                '- 需要检查网页时以内部浏览器为目标；浏览器是独立工作区，当前工作区不直接暴露浏览器工具。',
                hasRuntimeTool(snapshot, 'dispatch_agent')
                  ? '- dispatch_agent 目前只能派往项目，不能把浏览器作为子 Agent 目标；请用户切换到 Browser 工作区后继续。'
                  : '- Browser 工作区不允许派发子 Agent；请用户切换到 Browser 工作区后继续。'
              )
            }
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
      id: 'runtime.browser-observation',
      label: 'Browser Observation Strategy',
      stability: 'dynamic',
      source: 'runtime',
      priority: PromptSegmentPriority.runtime + 11,
      when: () => snapshot.browserModeActive,
      // 观察策略统一为结构优先、按需截图：什么时候需要视觉由模型按情况自己决定，不再是全局模式开关。
      render: () =>
        [
          '浏览器观察策略：结构优先，按需截图。',
          '- 优先使用 DOM 检查、选择器、元素 target、页面状态和结构化浏览器动作，减少视觉 token 成本。',
          '- 每个浏览器工具结果尾部附带 pageState（url/title/loadState/pending 事件/近期错误），轮内无需反复调 browser_get_page_state 确认。',
          '- 只有明确需要视觉判断（canvas/自定义控件、页面遮挡、拖拽/hover、布局核对）、用户要求截图或结构化方式失败时，才调用 browser_capture_screenshot。',
          '- 截图若高置信检测到登录、验证码或会话过期页面，系统会先弹出阻塞操作卡让用户在浏览器内完成登录，确认后自动重拍登录后的页面再继续。',
          '- 阻塞事件（dialog/download/permission）pending 时用 browser_list_pending_events + browser_handle_*；selector 未命中时先 browser_query_elements，click 可走坐标恢复链，仍失败则截图标注后 browser_act action=click_coordinates。',
          '- 保存页面媒体：browser_list_media_sources → browser_fetch_resource（downloads/）；被动下载事件仍用 browser_handle_download。',
          '- WYSIWYG 提取：browser_export_page、browser_extract、browser_capture_region 或 browser_list_page_resources；blob/DRM/m3u8/跨域 iframe 除外；懒加载内容先 browser_act action=scroll。',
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
