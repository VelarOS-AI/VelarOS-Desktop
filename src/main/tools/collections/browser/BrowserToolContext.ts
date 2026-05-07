import { AppError } from '@shared/error'
import { BrowserWorkspaceArtifactManager } from '../../../infrastructure/browser'
import type { VelaTool } from '../../ToolTypes'

type BrowserToolContext = Parameters<VelaTool<Record<string, never>>['execute']>[1]

function requireActiveBrowserSite(ctx: BrowserToolContext): void {
  if (!ctx.browser.isActive()) {
    throw new AppError(
      'VALIDATION',
      '当前还没有激活浏览器网站工作区，请先调用 enter_browser_site。'
    )
  }
}

function createArtifactManager(ctx: BrowserToolContext): BrowserWorkspaceArtifactManager {
  requireActiveBrowserSite(ctx)

  return new BrowserWorkspaceArtifactManager({
    readFile: (path, startLine, endLine, maxChars) =>
      ctx.browser.readFile(path, startLine, endLine, maxChars),
    writeFile: (path, content, options) => ctx.browser.writeFile(path, content, options),
    listFiles: (options) => ctx.browser.listFiles(options),
  })
}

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
