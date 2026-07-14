// 覆盖：browser 空间常驻工具集 + 页面导航/提取/点击（应直达，不派子 agent 兜底）+ page anchors。
import { check, finalText, toolsUsed } from '../analyze.mjs'

export default {
  id: '04-browser-navigate-extract',
  space: 'browser',
  browserSiteUrl: 'https://example.com',
  timeoutMs: 240_000,
  task: '打开 https://example.com ，告诉我页面标题和正文第一段；然后点击页面上的链接，告诉我跳到了哪个网址和那页的标题。',
  async assert(_ctx, { transcript }) {
    const tools = toolsUsed(transcript)
    const text = finalText(transcript)
    return [
      check('用了浏览器工具（enter_browser_site/inspect/act）',
        tools.some((t) => /browser|enter_browser/.test(t)), tools.join(',')),
      check('没有退化成派子 agent 兜底', !tools.includes('dispatch_agent'), tools.join(',')),
      check('提到 Example Domain', /example domain/i.test(text), text.slice(0, 80)),
      check('报告了跳转后的 iana 地址', /iana/i.test(text), text.slice(0, 120)),
    ]
  },
}
