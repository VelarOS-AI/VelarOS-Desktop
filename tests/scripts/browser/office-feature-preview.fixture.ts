import { join } from 'node:path'
import { app, BrowserWindow } from 'electron'

import { registerConversationMedia } from '../../../src/main/adapters/windows/ConversationMediaProtocol'
import { handleFeatureViews } from '../../../src/main/adapters/windows/FeatureViewProtocol'
import { readFeatureViewAsset } from '../../../src/main/infrastructure/storage/FeatureViewAssets'

const [directory, generation] = process.argv.slice(2)
app.setPath('userData', join(directory!, 'data'))
registerConversationMedia()
void app.whenReady().then(async () => {
  handleFeatureViews({
    async readViewAsset(id, path) {
      if (id !== generation) return null
      const response = await readFeatureViewAsset(
        directory!,
        [{ view: 'preview/index.html' }],
        path
      )
      response?.headers.set('X-VelarOS-Office-Preview', '1')
      return response
    },
  })
  const window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true },
  })
  await window.loadFile(join(directory!, 'host.html'))
})
