import { pathToFileURL } from 'node:url'

import { net, protocol } from 'electron'

import { Log } from '@velaros-ai/velaros/core'

import { resolveConversationMediaFile } from '../../infrastructure/storage/ConversationMediaFiles'

const Scheme = 'velaros-media'
const AssetPath = /^\/([a-f0-9]{32})\/([a-f0-9-]{36}\.(?:png|jpe?g|webp|gif|mp4|mp3))$/u

export function registerConversationMedia(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: Scheme, privileges: { standard: true, secure: true, stream: true } },
    { scheme: 'velaros-feature', privileges: { standard: true, secure: true } },
  ])
}

export function handleConversationMedia(root: string): void {
  protocol.handle(Scheme, async (request) => {
    const url = new URL(request.url)
    const match = AssetPath.exec(url.pathname)
    if (url.host !== 'generated' || !match || request.method !== 'GET')
      return new Response(null, { status: 404 })
    const [, directory, file] = match
    const range = request.headers.get('range')
    try {
      const asset = await resolveConversationMediaFile(root, directory!, file!)
      if (!asset) return new Response(null, { status: 404 })
      return await net.fetch(pathToFileURL(asset).href, {
        headers: range ? { Range: range } : {},
        signal: request.signal,
      })
    } catch (error) {
      Log.tag('ConversationMediaProtocol').debug('生成媒体文件不可用', { error })
      return new Response(null, { status: 404 })
    }
  })
}
