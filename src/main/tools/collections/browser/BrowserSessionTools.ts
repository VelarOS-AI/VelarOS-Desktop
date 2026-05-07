import { z } from 'zod'
import type { VelaTool } from '../../ToolTypes'
import {
  createArtifactManager,
  getActiveBrowserContext,
  requireActiveBrowserSite,
} from './BrowserToolContext'

const enterBrowserSite: VelaTool<{ url: string }> = {
  description:
    '打开并进入某个网站的浏览器会话。' +
    '会加载页面、把当前 session 的 browser mode 绑定到这个网站，并切换后续 browser 工具的私有文件目录。' +
    '【何时调用】：用户提到网站/URL、或要求访问/打开/分析某个页面时必须先调用本工具；' +
    '若 browser mode 已激活但目标 URL 与当前绑定网站不属于同一主站点，也应重新调用切换。' +
    '【首次进入 vs 切换】：首次进入会新建工作区；切换到新主站点会自动保留旧网站工作区内容，并以新主站点创建独立工作区。' +
    '【注意】：不要在未调用本工具的情况下直接调用 browser_inspect_page 或其他 browser 操作工具。',
  schema: z.object({
    url: z
      .string()
      .min(1)
      .describe(
        '要绑定的目标网站 URL；支持 https://、http:// 和 localhost；不带协议时默认补全 https://。'
      ),
  }),
  permissions: ['network', 'fs:write'],
  isConcurrencySafe: () => false,
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const browserContext = await ctx.browser.enterSite(url)
    const workspaceManifest = await createArtifactManager(ctx).ensureManifest(browserContext)

    return {
      active: true,
      browserContext,
      workspaceManifest,
      message: '已打开并进入当前网站的浏览器会话；如果之前已绑定其他网站，则已同步切换。',
    }
  },
}

const leaveBrowserSite: VelaTool<Record<string, never>> = {
  description:
    '退出当前浏览器网站工作区。' +
    '退出后当前 session 不再处于 browser mode，browser 专用文件工具也会失效。',
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    await ctx.browser.leaveSite()

    return {
      active: false,
      message: '已退出当前浏览器网站工作区。',
    }
  },
}

const browserShowPage: VelaTool<Record<string, never>> = {
  description:
    '确认当前内嵌浏览器页面已连接。' +
    '只会使用当前已绑定网站的内嵌页面，不提供任意脚本执行或跨网站文件访问。',
  schema: z.object({}),
  permissions: ['network'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.showPage()
  },
}

const browserHidePage: VelaTool<Record<string, never>> = {
  description:
    '断开当前内嵌浏览器页面但保留浏览器网站工作区。' +
    '适合收起可视页面；再次显示浏览器区域后会重新连接内嵌页面。',
  schema: z.object({}),
  permissions: [],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    requireActiveBrowserSite(ctx)

    return ctx.browser.hidePage()
  },
}

const getBrowserSiteContext: VelaTool<Record<string, never>> = {
  description: '查看当前 session 是否处于 browser mode，以及当前绑定的网站工作区信息。',
  schema: z.object({}),
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => ({
    active: ctx.browser.isActive(),
    browserContext: ctx.browser.getContext(),
  }),
}

const getBrowserWorkspaceManifest: VelaTool<Record<string, never>> = {
  description:
    '查看当前网站浏览器工区的结构化 manifest。' +
    '会返回网站 URL、origin、workspaceRoot 和标准 artifact 目录布局。',
  schema: z.object({}),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    return createArtifactManager(ctx).ensureManifest(getActiveBrowserContext(ctx))
  },
}

const browserSessionTools = {
  enter_browser_site: enterBrowserSite,
  leave_browser_site: leaveBrowserSite,
  browser_show_page: browserShowPage,
  browser_hide_page: browserHidePage,
  get_browser_site_context: getBrowserSiteContext,
  get_browser_workspace_manifest: getBrowserWorkspaceManifest,
}

export { browserSessionTools }
