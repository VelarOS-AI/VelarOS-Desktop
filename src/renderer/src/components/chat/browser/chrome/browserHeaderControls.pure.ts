export interface BrowserHeaderControlAvailability {
  addressDisabled: boolean
  pageActionsDisabled: boolean
}

/** 主页仍允许输入地址；只有依赖现有页面的导航按钮需要 browser context。 */
export function resolveBrowserHeaderControlAvailability(
  hasBrowserContext: boolean,
  busy: boolean
): BrowserHeaderControlAvailability {
  return {
    addressDisabled: busy,
    pageActionsDisabled: !hasBrowserContext || busy,
  }
}
