import { protocol } from 'electron'

import { Log } from '@velaros-ai/velaros/core'

import type { FeatureService } from '../../application/services/FeatureService'

/** 每个安装代次拥有独立资源来源；获得资源时重新检查启用状态。 */
export function handleFeatureViews(features: Pick<FeatureService, 'readViewAsset'>): void {
  protocol.handle('velaros-feature', async (request) => {
    try {
      const url = new URL(request.url)
      if (
        request.method === 'GET' &&
        !url.username &&
        !url.password &&
        !url.port &&
        /^[a-f0-9-]{36}$/u.test(url.hostname)
      ) {
        const result = await features.readViewAsset(
          url.hostname,
          decodeURIComponent(url.pathname.slice(1))
        )
        if (result) {
          const origin = `velaros-feature://${url.hostname}`
          const officePreview = result.headers.has('X-VelarOS-Office-Preview')
          result.headers.delete('X-VelarOS-Office-Preview')
          result.headers.set(
            'Content-Security-Policy',
            [
              "default-src 'none'",
              `script-src 'unsafe-inline' ${origin}`,
              `style-src 'unsafe-inline' ${origin}`,
              `img-src data: blob: ${origin}`,
              `font-src data: ${origin}`,
              ...(officePreview ? ['worker-src blob:'] : []),
              "base-uri 'none'",
              "form-action 'none'",
              officePreview ? 'sandbox allow-scripts allow-same-origin' : 'sandbox allow-scripts',
            ].join('; ')
          )
          return result
        }
      }
    } catch (error) {
      Log.tag('FeatureViewProtocol').debug('Feature 视图资源不可用', { error })
    }
    return new Response(null, { status: 404 })
  })
}
