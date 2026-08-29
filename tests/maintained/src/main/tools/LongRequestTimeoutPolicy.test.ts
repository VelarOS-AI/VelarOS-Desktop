import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  ImageGenerationModId,
  ImageGenerationRequestTimeoutMs,
  ImageGenerationSettingKeys,
} from '../../../../../src/mods/image-generation/contracts'
import {
  bindMediaGenerationConfigService,
  readImageGenerationRuntimeConfig,
  readVideoGenerationRuntimeConfig,
} from '../../../../../src/mods/image-generation/shared/main/MediaRuntime'
import {
  VideoGenerationModId,
  VideoGenerationRequestTimeoutMs,
  VideoGenerationSettingKeys,
} from '../../../../../src/mods/video-generation/contracts'
import {
  WebSearchModId,
  WebSearchRequestTimeoutMs,
  WebSearchSettingKeys,
} from '../../../../../src/mods/web-search/contracts'
import {
  bindWebSearchConfigService,
  readWebSearchRuntimeConfig,
} from '../../../../../src/mods/web-search/main/runtime/WebSearchRuntime'

void describe('long request timeout policy', () => {
  void test('uses one-hour runtime timeouts and ignores stored legacy timeout values', () => {
    const settings: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
      [ImageGenerationModId]: { requestTimeoutMs: 1 },
      [VideoGenerationModId]: { requestTimeoutMs: 1 },
      [WebSearchModId]: { requestTimeoutMs: 1 },
    }
    const configService = {
      readModSettings: (modId: string) => settings[modId] ?? {},
      patchModSettings: () => undefined,
    }

    bindMediaGenerationConfigService(configService)
    bindWebSearchConfigService(configService)

    assert.equal(readImageGenerationRuntimeConfig().requestTimeoutMs, 60 * 60 * 1_000)
    assert.equal(readVideoGenerationRuntimeConfig().requestTimeoutMs, 60 * 60 * 1_000)
    assert.equal(readWebSearchRuntimeConfig().requestTimeoutMs, 60 * 60 * 1_000)
    assert.equal(ImageGenerationRequestTimeoutMs, 60 * 60 * 1_000)
    assert.equal(VideoGenerationRequestTimeoutMs, 60 * 60 * 1_000)
    assert.equal(WebSearchRequestTimeoutMs, 60 * 60 * 1_000)
    assert.equal('requestTimeoutMs' in ImageGenerationSettingKeys, false)
    assert.equal('requestTimeoutMs' in VideoGenerationSettingKeys, false)
    assert.equal('requestTimeoutMs' in WebSearchSettingKeys, false)
  })
})
