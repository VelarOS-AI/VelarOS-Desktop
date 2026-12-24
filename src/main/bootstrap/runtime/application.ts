import { app, dialog } from 'electron'

import { isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { createModelRuntimeComposition } from '@velaros-ai/velaros/model'

import {
  handleConversationMedia,
  registerConversationMedia,
} from '../../adapters/windows/ConversationMediaProtocol'
import { WindowManager } from '../../adapters/windows/WindowManager'
import { handleFeatureViews } from '../../adapters/windows/FeatureViewProtocol'
import {
  buildConfigLoadFailureDialog,
  buildDataRootLockedDialog,
} from '../../domain/rules/StartupDialogCopy'
import { fetchThroughSystemProxy } from '../../infrastructure/native/SystemHttpTransport'
import {
  openStandardNodeRuntime,
  type StandardNodeRuntime,
} from '../../infrastructure/StandardNodeRuntime'
import { readApplicationEnvironment, resolveAppDisplayName } from '../../utils/application'
import { MainComposition } from '../assembly/Composition'
import { assembleSessionPermissions } from '../assembly/RendererIntegration'
import { closeStorage, dataRootLock, storagePathService } from '../assembly/SharedResources'

import { ApplicationEnvironment } from './ApplicationEnvironment'
import {
  type ApplicationApi,
  type ApplicationServices,
  createApplication,
} from './ApplicationRuntime'
import { MainServices } from './MainServices'

/** 启动入口拿到的东西：应用的生命周期合同，外加启动烟测用来确认界面真的渲染出来的探针。 */
interface AssembledApplication {
  readonly application: ApplicationApi
  /** 主窗口渲染出了内容才是 true；页面加载完成而界面空白时是 false。 */
  confirmMainWindowRendered(): Promise<boolean>
}

/** 组合根持有宿主设施，应用模块通过合同协调它们的启动与退出。 */
export function assembleApplication(): AssembledApplication {
  const variables = Object.freeze({ ...process.env })
  const configuration = readApplicationEnvironment(variables)
  const modelRuntime = createModelRuntimeComposition({
    environment: variables,
    fetch: fetchThroughSystemProxy,
  })
  const sessionPermissions = assembleSessionPermissions()
  const environment = new ApplicationEnvironment({
    sessionPermissions,
    appDisplayName: resolveAppDisplayName(app.isPackaged),
    providerScriptRegistry: modelRuntime.providerScriptRegistry,
  })
  const windows = new WindowManager({
    isShuttingDown: () => application.isShuttingDown,
    canOpenWindows: () => application.canOpenWindows,
  })
  let nodeRuntime: StandardNodeRuntime
  const application: ApplicationApi = createApplication({
    prepareBeforeReady: () => {
      registerConversationMedia()
      environment.prepareBeforeReady()
    },
    prepareAfterReady: async () => {
      handleConversationMedia(storagePathService.getConversationRuntimeDir())
      environment.prepareAfterReady({ applyDockIcon: () => windows.applyDockIcon() })
      nodeRuntime = await openStandardNodeRuntime(
        app.isPackaged ? process.resourcesPath : undefined,
        storagePathService.getDataRootDir()
      )
    },
    acquireStorage: () => {
      const acquired = dataRootLock.acquire()
      if (!acquired.acquired) {
        const copy = buildDataRootLockedDialog(acquired.heldBy)
        dialog.showErrorBox(copy.title, copy.detail)
        return false
      }
      app.once('will-quit', closeStorage)
      process.once('exit', closeStorage)
      return true
    },
    createServices: (): ApplicationServices => {
      try {
        const bundle = new MainComposition(
          modelRuntime,
          configuration.deployment,
          sessionPermissions,
          {
            focusMainWindowAtPagePath: windows.focusMainWindowAtPagePath,
            browserPages: windows.browserPages,
          }
        ).createServiceBundle(nodeRuntime)
        handleFeatureViews(bundle.features)
        return new MainServices(bundle, windows.closeAllWindows)
      } catch (error) {
        if (error instanceof AppError && isString(error.context?.configPath)) {
          const copy = buildConfigLoadFailureDialog(
            error.context.configPath,
            AppError.getMessage(error.cause)
          )
          dialog.showErrorBox(copy.title, copy.detail)
        }
        throw error
      }
    },
    prepareWindows: () => {
      windows.registerAppHandlers()
      app.once('will-quit', windows.register())
    },
    openMainWindow: async () => {
      await windows.createMainWindow()
    },
    focusMainWindow: windows.focusMainWindow,
    closeMainWindow: windows.requestMainWindowClose,
  })
  return { application, confirmMainWindowRendered: () => windows.confirmMainWindowRendered() }
}
