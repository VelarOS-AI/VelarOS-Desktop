import { describe, expect, test } from 'bun:test'

import { AppResourcePluginService } from '../../../src/main/resources/AppResourcePluginService'

const missingResolver = { resolve: () => null }

describe('AppResourcePluginService Whisper catalog', () => {
  test('exposes Chromium Web Speech fallback before installation', () => {
    const catalog = new AppResourcePluginService({
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: missingResolver,
      userInstallRoot: () => '/plugins',
    }).listCatalog()
    const whisper = catalog.plugins.find((plugin) => plugin.id === 'whisper')

    expect(whisper?.status).toBe('fallback')
    expect(whisper?.fallbackAvailable).toBeTrue()
    expect(whisper?.capabilities).toContainEqual({
      id: 'chromium-web-speech',
      status: 'fallback',
    })
  })

  test('reports local speech-to-text after installation', () => {
    const catalog = new AppResourcePluginService({
      codeGraphResolver: missingResolver,
      markItDownResolver: missingResolver,
      cloakBrowserResolver: missingResolver,
      computerUseResolver: missingResolver,
      whisperResolver: {
        resolve: () => ({
          command: '/plugins/whisper/bin/whisper-cli',
          modelPath: '/plugins/whisper/models/ggml-small.bin',
          packageRoot: '/plugins/whisper',
          version: '1.8.6',
        }),
      },
      userInstallRoot: () => '/plugins',
    }).listCatalog()
    const whisper = catalog.plugins.find((plugin) => plugin.id === 'whisper')

    expect(whisper?.status).toBe('available')
    expect(whisper?.runtime?.version).toBe('1.8.6')
    expect(whisper?.capabilities).toContainEqual({
      id: 'local-speech-to-text',
      status: 'available',
    })
  })
})
