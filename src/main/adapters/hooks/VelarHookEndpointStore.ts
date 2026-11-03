import { rm } from 'node:fs/promises'

import { writeJsonFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import type { VelarHookEndpointRecord } from '../../domain/types/HooksTypes'

/** 凭据文件的发布和回收；调用顺序由 HTTP 生命周期所有者控制。 */
export interface VelarHookEndpointStoreApi {
  write(record: VelarHookEndpointRecord): Promise<void>
  remove(): Promise<void>
}

export class VelarHookEndpointStore implements VelarHookEndpointStoreApi {
  constructor(private readonly filePath: string) {}

  public write(record: VelarHookEndpointRecord): Promise<void> {
    return writeJsonFileAtomically(this.filePath, record, {
      mode: 0o600,
      space: 2,
      trailingNewline: true,
    })
  }

  public remove(): Promise<void> {
    return rm(this.filePath, { force: true })
  }
}
