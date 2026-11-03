import { readFile } from 'node:fs/promises'

import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

/** 已验签路由的持久化端口，位置由宿主组合根提供。 */
export interface CloudRoutingManifestStoreApi {
  load(): Promise<unknown>
  save(manifest: unknown): Promise<void>
}

export class CloudRoutingManifestStore implements CloudRoutingManifestStoreApi {
  public constructor(private readonly path: string) {}

  public async load(): Promise<unknown> {
    const raw = await readFile(this.path, 'utf8')
    return JSON.parse(raw) as unknown
  }

  public async save(manifest: unknown): Promise<void> {
    await writeJsonFileAtomically(this.path, manifest, {
      mode: 0o600,
      trailingNewline: true,
    })
  }
}
