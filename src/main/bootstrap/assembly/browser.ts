import { BrowserWindow, dialog } from 'electron'

import { createElectronBrowserRuntime } from '@velaros-ai/capabilities/browser/electron'

import {
  resolveTrustedRendererIpcOrigins,
  shouldAdmitRendererIpcPermission,
} from '../../adapters/ipc/rendererPolicy'
import {
  BrowserService,
  type BrowserSessionPagesApi,
} from '../../application/services/BrowserService'
import type { ConfigServiceApi } from '../../application/services/ConfigService'
import type { SessionPermissionServiceApi } from '../../application/services/SessionPermissionService'
import { selectBrowserWebAuthnAccount } from '../../domain/rules/BrowserRules'

import { storagePathService } from './SharedResources'

/**
 * 浏览器运行时一个进程一份，归浏览器服务持有。页面发起的权限请求经会话权限服务交给运行时，
 * 由模型或用户处理；不归任何页面会话的请求按可信来源判；一个网站有多个 Passkey 账号时弹对话框让用户选。
 * 每个主会话持有独立原生页面；窗口显示与运行结束不更换页面。
 */
export function assembleBrowser(deps: {
  configService: Pick<ConfigServiceApi, 'browserConfig'>
  sessionPermissions: Pick<SessionPermissionServiceApi, 'registerBrowserHandler'>
  pages: BrowserSessionPagesApi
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
    pages: deps.pages,
  })
}
