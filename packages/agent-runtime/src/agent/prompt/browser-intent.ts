import type { ModelMessage } from 'ai'

import { logRuntime } from '@velaros/core/logger'

const log = logRuntime.tag('BrowserIntentPrompt')

interface BrowserIntentHint {
  action:
    | 'enter-site'
    | 'use-current-site'
    | 'ask-for-target'
    | 'request-browser-plugin'
  targetUrl: string | null
  reason: string
}

const EXPLICIT_URL_PATTERN = /\bhttps?:\/\/[^\s<>"'`）)\]}]+/i
const LOCALHOST_PATTERN = /\blocalhost(?::\d{2,5})?(?:\/[^\s<>"'`）)\]}]*)?/i
const DOMAIN_PATTERN =
  /\b(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:com|org|net|io|ai|app|dev|cn|cc|co|edu|gov|me|tv|xyz|site|shop|top|info|biz|cloud|online|tech|localhost)(?::\d{2,5})?(?:\/[^\s<>"'`）)\]}]*)?/i

const EXPLICIT_WEBSITE_TASK_PATTERN =
  /(网站|网页|网址|浏览器|打开链接|访问链接|页面链接|帮我看看|帮我打开|看一下这个|去这个|访问一下|打开一下|web\s*site|website|webpage|browser|url|open\s+this|visit\s+this|check\s+this\s+out)/i
const CURRENT_PAGE_ACTION_PATTERN =
  /(点击|填写|输入|登录|注册|提交|搜索|筛选|抓取|提取|下载|截图|检查页面|分析页面|看看当前页面|查看页面|获取页面|读取页面|当前页面|这个页面|刷新页面|click|fill|type|login|submit|search|scrape|extract|download|screenshot|inspect|analyze\s+page|check\s+page|get\s+page|read\s+page)/i
function trimUrlPunctuation(value: string): string {
  return value.replace(/[，。！？、；：,.!?;:]+$/u, '')
}

function normalizeUrl(value: string): string | null {
  const candidate = trimUrlPunctuation(value.trim())
  if (!candidate) {
    return null
  }

  try {
    return new URL(candidate).toString()
  } catch (error) {
    log.debug('浏览器意图 URL 解析失败，继续尝试协议补全', { value: candidate, error })
    // 继续走下面的协议补全推断。
  }

  try {
    const withProtocol = candidate.startsWith('localhost')
      ? `http://${candidate}`
      : `https://${candidate}`
    return new URL(withProtocol).toString()
  } catch (error) {
    log.debug('browser intent URL parse failed after protocol inference', { value: candidate, error })
    return null
  }
}

function extractTargetUrl(text: string): string | null {
  const explicitUrl = text.match(EXPLICIT_URL_PATTERN)?.[0]
  if (explicitUrl) {
    return normalizeUrl(explicitUrl)
  }

  const localhost = text.match(LOCALHOST_PATTERN)?.[0]
  if (localhost) {
    return normalizeUrl(localhost)
  }

  const domain = text.match(DOMAIN_PATTERN)?.[0]
  if (!domain) {
    return null
  }

  return normalizeUrl(domain)
}

function getOrigin(value: LooseOptional<string>): string | null {
  if (!value) {
    return null
  }

  try {
    return new URL(value).origin
  } catch (error) {
    log.debug('browser intent origin parse failed', { value, error })
    return null
  }
}

function extractTextFromContent(content: ModelMessage['content']): string {
  if (typeof content === 'string') {
    return content
  }

  if (!Array.isArray(content)) {
    return ''
  }

  return content
    .map((part) => {
      if (typeof part === 'string') {
        return part
      }

      if (!part || typeof part !== 'object') {
        return ''
      }

      const type = Reflect.get(part, 'type')
      if (type === 'text') {
        return String(Reflect.get(part, 'text') ?? '')
      }

      return ''
    })
    .filter(Boolean)
    .join('\n')
}

function extractLatestUserText(messages: ModelMessage[]): string | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message.role !== 'user') {
      continue
    }

    const text = extractTextFromContent(message.content).trim()
    if (text) {
      return text
    }
  }

  return null
}

function detectBrowserIntent(
  messages: ModelMessage[],
  options: {
    browserModeActive: boolean
    browserToolsAvailable: boolean
    browserToolsRequestable?: boolean
    currentBrowserUrl?: string | null
  }
): BrowserIntentHint | null {
  if (!options.browserToolsAvailable && !options.browserToolsRequestable) {
    return null
  }

  const latestUserText = extractLatestUserText(messages)
  if (!latestUserText) {
    return null
  }

  const targetUrl = extractTargetUrl(latestUserText)
  if (targetUrl) {
    if (!options.browserToolsAvailable) {
      if (options.browserToolsRequestable) {
        return {
          action: 'request-browser-plugin',
          targetUrl,
          reason: '最近用户消息包含 URL 或域名，但 Browser Use 插件尚未加载。',
        }
      }

      return null
    }

    if (
      options.browserModeActive &&
      getOrigin(targetUrl) !== null &&
      getOrigin(targetUrl) === getOrigin(options.currentBrowserUrl)
    ) {
      return {
        action: 'use-current-site',
        targetUrl,
        reason: '最近用户消息包含 URL 或域名，且当前 browser 已在同一网站。',
      }
    }

    return {
      action: 'enter-site',
      targetUrl,
      reason: '最近用户消息包含 URL 或域名。',
    }
  }

  if (options.browserModeActive && CURRENT_PAGE_ACTION_PATTERN.test(latestUserText)) {
    return {
      action: 'use-current-site',
      targetUrl: null,
      reason: '当前已在 browser mode，且用户消息像是在指挥当前网页。',
    }
  }

  if (EXPLICIT_WEBSITE_TASK_PATTERN.test(latestUserText)) {
    return {
      action: 'ask-for-target',
      targetUrl: null,
      reason: '最近用户消息明确提到网站或网页，但未包含可打开的 URL。',
    }
  }

  return null
}

export { detectBrowserIntent, extractLatestUserText, extractTargetUrl }
export type { BrowserIntentHint }
export { detectBrowserIntent as detectBrowserIntentHint }
