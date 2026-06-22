import { appendFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { SystemSafetyLogRecord } from '@velaros/core/types'

import { storagePathService } from '../core/PathService'

class SystemSafetyJsonlLogStore {
  constructor(
    private readonly filePath = join(storagePathService.getLogsDir(), 'system-safety.jsonl')
  ) {}

  public async append(record: SystemSafetyLogRecord): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true })
    await appendFile(this.filePath, `${JSON.stringify(record)}\n`, 'utf8')
  }
}

export { SystemSafetyJsonlLogStore }
