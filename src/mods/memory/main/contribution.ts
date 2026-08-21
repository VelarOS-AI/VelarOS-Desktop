import { defineDesktopModMainContribution } from '../../mainRegistry'
import { MemoryModId } from '../manifest'

import { MemoryIpc } from './Ipc'

/**
 * Memory 的运行时仍由唯一 Composition 在 Agent 主链之前装配；这里仅接管标准 IPC 注册点，
 * 不另起服务、后端或启动顺序。
 */
export const MemoryModMainContribution = defineDesktopModMainContribution({
  modId: MemoryModId,
  trust: 'bundled-official',
  services: [],
  ipc: [
    {
      id: 'memory.runtime',
      create: (services) =>
        new MemoryIpc(
          services.memoryService,
          services.memoryStore,
          services.sessionMemoryCaptureStore,
          services.configService
        ),
    },
  ],
  lifecycle: [],
  kernelModules: [],
  capabilities: [],
})
