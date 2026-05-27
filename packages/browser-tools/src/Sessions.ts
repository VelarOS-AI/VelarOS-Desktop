import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  BrowserArtifactReadCapability,
  BrowserControlCapability,
  BrowserObserveCapability,
  BrowserSessionCapability,
} from './Capabilities'
import { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite } from './Context'
import type { VelaTool } from './Types'

/** 进入或切换当前 session 的 browser site 工作区。 */
const enterBrowserSite: VelaTool<{ url: string }> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '打开并进入某个网站的浏览器会话。' +
      '会加载页面、把当前 session 的 browser mode 绑定到这个网站，并切换后续 browser 工具的私有文件目录。' +
      '【何时调用】：用户提到网站/URL、或要求访问/打开/分析某个页面时必须先调用本工具；' +
      '若 browser mode 已激活但目标 URL 与当前绑定网站不属于同一主站点，也应重新调用切换。' +
      '【首次进入 vs 切换】：首次进入会新建工作区；切换到新主站点会自动保留旧网站工作区内容，并以新主站点创建独立工作区。' +
      '【注意】：不要在未调用本工具的情况下直接调用 browser_inspect_page 或其他 browser 操作工具。',
  }),
  schema: z.object({
    url: z
      .string()
      .min(1)
      .describe(
        '要绑定的目标网站 URL；支持 https://、http:// 和 localhost；不带协议时默认补全 https://。'
      ),
  }),
  permissions: ['network', 'fs:write'],
  capabilities: BrowserSessionCapability,
  isConcurrencySafe: () => false,
  execute: async ({ url }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // enterSite 会打开页面、绑定当前 session，并准备站点级 context。
    const browserContext = await ctx.browser.enterSite(url)
    // 首次进入站点时确保 manifest 存在，后续 artifact 工具才能按标准目录写入。
    const workspaceManifest = await createArtifactManager(ctx).ensureManifest(browserContext)

    return {
      active: true,
      browserContext,
      workspaceManifest,
      message: '已打开并进入当前网站的浏览器会话；如果之前已绑定其他网站，则已同步切换。',
    }
  },
}

/** 退出当前 browser site 模式。 */
const leaveBrowserSite: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '退出当前浏览器网站工作区。' +
      '退出后当前 session 不再处于 browser mode，browser 专用文件工具也会失效。',
  }),
  schema: z.object({}),
  permissions: [],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 只解除当前 session 的 browser mode，不删除站点工作区产物。
    await ctx.browser.leaveSite()

    return {
      active: false,
      message: '已退出当前浏览器网站工作区。',
    }
  },
}

/** 显示并连接当前受控浏览器页面。 */
const browserShowPage: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '确认当前内嵌浏览器页面已连接。' +
      '只会使用当前已绑定网站的内嵌页面，不提供任意脚本执行或跨网站文件访问。',
  }),
  schema: z.object({}),
  permissions: ['network'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 即使 isAvailable 已判断一次，执行前仍校验，防止状态在调用间变化。
    requireActiveBrowserSite(ctx)

    return ctx.browser.showPage()
  },
}

/** 隐藏当前受控浏览器页面。 */
const browserHidePage: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '断开当前内嵌浏览器页面但保留浏览器网站工作区。' +
      '适合收起可视页面；再次显示浏览器区域后会重新连接内嵌页面。',
  }),
  schema: z.object({}),
  permissions: [],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // hidePage 保留 session，后续 showPage 可重新显示。
    requireActiveBrowserSite(ctx)

    return ctx.browser.hidePage()
  },
}

/** 读取当前 browser mode 状态和绑定站点信息。 */
const getBrowserSiteContext: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'browser',
    description: '查看当前 session 是否处于 browser mode，以及当前绑定的网站工作区信息。',
  }),
  schema: z.object({}),
  permissions: [],
  capabilities: BrowserObserveCapability,
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => ({
    // 这个工具本身可在未激活时调用，用于探测状态。
    active: ctx.browser.isActive(),
    browserContext: ctx.browser.getContext(),
  }),
}

/** 读取或创建当前站点工作区 manifest。 */
const getBrowserWorkspaceManifest: VelaTool<Record<string, never>> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '查看当前网站浏览器工区的结构化 manifest。' +
      '会返回网站 URL、origin、workspaceRoot 和标准 artifact 目录布局。',
  }),
  schema: z.object({}),
  permissions: ['fs:read', 'fs:write'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // ensureManifest 是幂等操作，缺失时会补齐标准目录说明。
    return createArtifactManager(ctx).ensureManifest(getActiveBrowserContext(ctx))
  },
}

/** session 类 browser 工具出口。 */
const browserSessionTools = {
  enter_browser_site: enterBrowserSite,
  leave_browser_site: leaveBrowserSite,
  browser_show_page: browserShowPage,
  browser_hide_page: browserHidePage,
  get_browser_site_context: getBrowserSiteContext,
  get_browser_workspace_manifest: getBrowserWorkspaceManifest,
}

export { browserSessionTools }
