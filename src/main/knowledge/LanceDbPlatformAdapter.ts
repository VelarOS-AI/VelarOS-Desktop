import type * as LanceDb from '@lancedb/lancedb'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { loadLanceDbPlugin } from './LanceDbPlugin'

type LanceDbModule = typeof LanceDb
type LanceDbConnection = Awaited<ReturnType<LanceDbModule['connect']>>

const log = Log.tag('LanceDbPlatformAdapter')
let activeModule: Nullable<LanceDbModule> = null

async function resolveModule(required: boolean): Promise<Nullable<LanceDbModule>> {
  try {
    activeModule = await loadLanceDbPlugin()
    return activeModule
  } catch (error) {
    if (required) throw error
    log.debug('LanceDB 插件未启用，知识向量层保持空状态', { error })
    return null
  }
}

function requireActiveModule(): LanceDbModule {
  if (activeModule) return activeModule
  throw new AppError('UNAVAILABLE', 'LanceDB 向量插件尚未安装或未启用')
}

class OptionalLanceDbConnection {
  private connection: Nullable<LanceDbConnection> = null

  public constructor(private readonly path: string) {}

  public async tableNames(): Promise<string[]> {
    const connection = await this.resolveConnection(false)
    return connection ? connection.tableNames() : []
  }

  public async openTable(...args: Parameters<LanceDbConnection['openTable']>) {
    return (await this.resolveConnection(true)).openTable(...args)
  }

  public async createTable(...args: Parameters<LanceDbConnection['createTable']>) {
    return (await this.resolveConnection(true)).createTable(...args)
  }

  public close(): void {
    this.connection?.close()
    this.connection = null
  }

  private async resolveConnection(required: true): Promise<LanceDbConnection>
  private async resolveConnection(required: false): Promise<Nullable<LanceDbConnection>>
  private async resolveConnection(required: boolean): Promise<Nullable<LanceDbConnection>> {
    if (this.connection) return this.connection
    const module = await resolveModule(required)
    if (!module) return null
    this.connection = await module.connect(this.path)
    return this.connection
  }
}

/**
 * 兼容已发布 Platform Memory 的静态 LanceDB import，同时把真正的原生模块改为插件懒加载。
 * 新版 Platform Memory 直接消费 loadLanceDb port；该版本发布并升级后即可移除此适配层。
 */
export function connect(path: string): Promise<OptionalLanceDbConnection> {
  return Promise.resolve(new OptionalLanceDbConnection(path))
}

export const Index = {
  btree: (...args: Parameters<LanceDbModule['Index']['btree']>) =>
    requireActiveModule().Index.btree(...args),
  bitmap: (...args: Parameters<LanceDbModule['Index']['bitmap']>) =>
    requireActiveModule().Index.bitmap(...args),
  ivfFlat: (...args: Parameters<LanceDbModule['Index']['ivfFlat']>) =>
    requireActiveModule().Index.ivfFlat(...args),
}
