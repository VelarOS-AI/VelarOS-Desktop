import { readFile, writeFile } from 'node:fs/promises'

import { storagePathService } from '../core/PathService'

type DesktopRoutingMarket = 'cn' | 'global'

export class DesktopRoutingManifestStore {
  public async load(market: DesktopRoutingMarket): Promise<unknown> {
    const raw = await readFile(storagePathService.getDesktopRoutingManifestPath(market), 'utf8')
    return JSON.parse(raw) as unknown
  }

  public async save(market: DesktopRoutingMarket, manifest: unknown): Promise<void> {
    await writeFile(
      storagePathService.getDesktopRoutingManifestPath(market),
      `${JSON.stringify(manifest)}\n`,
      { encoding: 'utf8', mode: 0o600 }
    )
  }
}
