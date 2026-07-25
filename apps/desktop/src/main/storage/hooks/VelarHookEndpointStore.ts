import { chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { stringifyPretty } from '@velaros-ai/core'
import type { VelarHookHttpEndpoint } from '@velaros-ai/core/types'

interface VelarHookEndpointRecord extends VelarHookHttpEndpoint {
  token: string
  updatedAt: number
}

class VelarHookEndpointStore {
  constructor(private readonly filePath: string) {}

  public async write(record: VelarHookEndpointRecord): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true })
    await writeFile(this.filePath, `${stringifyPretty(record)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    })
    await chmod(this.filePath, 0o600)
  }

  public async remove(): Promise<void> {
    await rm(this.filePath, { force: true })
  }
}

export { VelarHookEndpointStore }
export type { VelarHookEndpointRecord }
