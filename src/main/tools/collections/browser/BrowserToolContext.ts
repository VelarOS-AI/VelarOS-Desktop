import { AppError } from '@shared/error'
import { BrowserWorkspaceArtifactManager } from '../../../infrastructure/browser'
import type { VelaTool } from '../../ToolTypes'

/** Browser 工具 execute 函数拿到的上下文类型。 */
type BrowserToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

/** 确保当前 session 已进入 browser site 模式。 */
function requireActiveBrowserSite(ctx: BrowserToolContext): void {
  if (!ctx.browser.isActive()) {
    throw new AppError(
      'VALIDATION',
      '当前还没有激活浏览器网站工作区，请先调用 enter_browser_site。'
    )
  }
}

/**
 * 创建当前 browser 工作区的 artifact manager。
 *
 * manager 只通过 ToolBrowserApi 读写文件，因此天然被限制在当前站点的私有目录中。
 */
function createArtifactManager(ctx: BrowserToolContext): BrowserWorkspaceArtifactManager {
  requireActiveBrowserSite(ctx)

  // 用 browser 文件 API 适配 artifact manager，避免它直接依赖 workspace/root 路径。
  return new BrowserWorkspaceArtifactManager({
    readFile: (path, startLine, endLine, maxChars) =>
      ctx.browser.readFile(path, startLine, endLine, maxChars),
    writeFile: (path, content, options) => ctx.browser.writeFile(path, content, options),
    listFiles: (options) => ctx.browser.listFiles(options),
  })
}

/** 读取当前激活的 BrowserSiteContext；未激活时抛出用户可读错误。 */
function getActiveBrowserContext(ctx: BrowserToolContext) {
  requireActiveBrowserSite(ctx)
  const browserContext = ctx.browser.getContext()
  if (!browserContext) {
    throw new AppError('VALIDATION', '当前还没有激活浏览器网站工作区。')
  }

  return browserContext
}

export { createArtifactManager, getActiveBrowserContext, requireActiveBrowserSite }
export type { BrowserToolContext }
