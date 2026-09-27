import { app, dialog } from 'electron'

import { createModelRuntimeComposition } from '@velaros-ai/model'

import { WindowManager } from '../../adapters/windows/WindowManager'
import {
  buildDataRootLockedDialog,
  buildSchemaGenerationBlockedDialog,
} from '../../domain/rules/StartupDialogCopy'
import { readApplicationEnvironment, resolveAppDisplayName } from '../../utils/application'
import { MainComposition } from '../assembly/Composition'
import { assembleSessionPermissions } from '../assembly/RendererIntegration'
import { closeStorage, dataRootLock } from '../assembly/SharedResources'
import { dataRootSchemaGuard } from '../assembly/SharedResources'

import { ApplicationEnvironment } from './ApplicationEnvironment'
import { type ApplicationApi, createApplication } from './ApplicationRuntime'
import { MainServices, type MainServicesApi } from './MainServices'

/** 组合根持有宿主设施，应用模块通过合同协调它们的启动与退出。 */
export function assembleApplication(): ApplicationApi {
  const variables = Object.freeze({ ...process.env })
  const configuration = readApplicationEnvironment(variables)
  const modelRuntime = createModelRuntimeComposition({ environment: variables })
  const sessionPermissions = assembleSessionPermissions()
  const environment = new ApplicationEnvironment({
    sessionPermissions,
    developmentWorkspaceRoot: configuration.development ? process.cwd() : null,
    appDisplayName: resolveAppDisplayName(app.isPackaged),
    providerScriptRegistry: modelRuntime.providerScriptRegistry,
  })
  const windows = new WindowManager({
    requestRelaunch: (reason) => application.requestRelaunch(reason),
    isShuttingDown: () => application.isShuttingDown,
    canOpenWindows: () => application.canOpenWindows,
  })
  const application: ApplicationApi = createApplication({
    development: configuration.development,
    prepareBeforeReady: () => environment.prepareBeforeReady(),
    prepareAfterReady: () =>
      environment.prepareAfterReady({ applyDockIcon: () => windows.applyDockIcon() }),
    acquireStorage: () => {
      const acquired = dataRootLock.acquire()
      if (!acquired.acquired) {
        const copy = buildDataRootLockedDialog(acquired.heldBy)
        dialog.showErrorBox(copy.title, copy.detail)
        return false
      }
      app.once('will-quit', closeStorage)
      process.once('exit', closeStorage)
      const schema = dataRootSchemaGuard.evaluate()
      if (schema.blocked) {
        const copy = buildSchemaGenerationBlockedDialog(schema)
        dialog.showErrorBox(copy.title, copy.detail)
        return false
      }
      return true
    },
    commitStorage: () => dataRootSchemaGuard.commit(),
    createServices: (): MainServicesApi =>
      new MainServices(
        new MainComposition(modelRuntime, configuration.deployment, sessionPermissions, {
          focusMainWindowAtPagePath: windows.focusMainWindowAtPagePath,
          showBrowserPreviewWindow: windows.showBrowserPreviewWindow,
          showBackgroundBrowserPreview: windows.showBackgroundBrowserPreview,
          closeBrowserPreviewWindow: windows.closeBrowserPreviewWindow,
        }).createServiceBundle()
      ),
    prepareWindows: () => {
      windows.registerAppHandlers()
      app.once('will-quit', windows.register())
    },
    openMainWindow: async () => {
      await windows.createMainWindow()
    },
    focusMainWindow: windows.focusMainWindow,
  })
  return application
}
