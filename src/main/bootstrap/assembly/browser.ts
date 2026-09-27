import { createElectronBrowserRuntime } from '@velaros-ai/velaros/browser/electron'
import { BrowserWindow, dialog } from 'electron'

import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../adapters/ipc'
import { BrowserBackgroundPages } from '../../adapters/windows/BrowserBackgroundPages'
import { sessionAccess } from '../../application/runtime/SessionAccess'
import { BrowserPreviewService } from '../../application/services/BrowserPreviewService'
import { BrowserService, type BrowserServiceApi } from '../../application/services/BrowserService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import { selectBrowserWebAuthnAccount } from '../../domain/rules/BrowserRules'
import { storagePathService } from './SharedResources'

/**
 * 浏览器运行时一个进程一份，归浏览器服务持有。页面发起的权限请求经会话权限服务交给运行时，
 * 由模型或用户处理；不归任何页面会话的请求按可信来源判；一个网站有多个 Passkey 账号时弹对话框让用户选。
 * 界面没挂着网页的会话在运行里要用网页时，由主进程开的后台页面顶上。
 */
export function assembleBrowser(deps: {
  configService: Pick<ConfigServiceApi, 'browserConfig'>
  sessionPermissions: Pick<SessionPermissionServiceApi, 'registerBrowserHandler'>
}): BrowserService {
  const trustedOrigins = resolveTrustedRendererIpcOrigins(process.env)
  return new BrowserService({
    createRuntime: (callbacks) =>
      createElectronBrowserRuntime({
        ...callbacks,
        registerPermissionRequestHandler: (session, handler) =>
          deps.sessionPermissions.registerBrowserHandler(session, handler),
        resolveUnmanagedPermissionRequest: (input) =>
          shouldAdmitRendererIpcPermission(input, { trustedOrigins }),
        selectWebAuthnAccount: (request) =>
          selectBrowserWebAuthnAccount(request, (options) => {
            const parent = BrowserWindow.getFocusedWindow()
            return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
          }),
      }),
    siteWorkspacePath: (url) => storagePathService.getBrowserSiteWorkspacePath(url),
    userScriptsPath: storagePathService.getBrowserUserScriptsPath(),
    searchEngine: () => deps.configService.browserConfig.searchEngine,
    backgroundPages: new BrowserBackgroundPages(),
  })
}

/** 画中画观察窗：只在外部浏览器模式下有画面；账号掉线时取帧租约失效，流随之停下。 */
export function assembleBrowserPreview(deps: {
  browser: Pick<BrowserServiceApi, 'getSite' | 'previewFrames'>
  configService: Pick<ConfigServiceApi, 'browserConfig'>
}): BrowserPreviewService {
  return new BrowserPreviewService({
    createLease: () => sessionAccess.createLease(),
    automationMode: () => deps.configService.browserConfig.automationMode,
    context: (sessionId) => deps.browser.getSite(sessionId),
    source: deps.browser.previewFrames,
  })
}
