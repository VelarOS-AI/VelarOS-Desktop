import { readFile } from 'node:fs/promises'

import { writeJsonFileAtomically } from '@velaros-ai/core/utils/FilePersistence'

import type { CloudRoutingManifestStore } from '../../account/CloudEndpointResolver'
import { storagePathService } from '../core/PathService'

type DesktopRoutingMarket = 'cn' | 'global'

export class DesktopRoutingManifestStore implements CloudRoutingManifestStore {
  readonly #path: string

  public constructor(market: DesktopRoutingMarket) {
    this.#path = storagePathService.getDesktopRoutingManifestPath(market)
  }

  public async load(): Promise<unknown> {
    const raw = await readFile(this.#path, 'utf8')
    return JSON.parse(raw) as unknown
  }

  public async save(manifest: unknown): Promise<void> {
    await writeJsonFileAtomically(this.#path, manifest, {
      mode: 0o600,
      trailingNewline: true,
    })
  }
}
