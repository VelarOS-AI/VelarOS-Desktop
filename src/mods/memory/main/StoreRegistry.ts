import type { CapabilityToken } from '@velaros-ai/kernel/contracts/abi'
import {
  memoryStoreCapabilityId,
  type MemoryStoreCapabilityRegistry,
  type MemoryStoreCapabilityService,
} from '@velaros-ai/memory/adapter-kernel'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'

/**
 * 记忆后端的**宿主侧注册表**（§九 9.3 token 族的 Desktop 落点）。
 *
 * 为什么不直接用进程内 `Kernel`：能力服务是在 `host.start()` 的 activate 里注册的，
 * 而 `start()` 发生在 warmup——比 Composition 装配记忆适配器晚。把解析挂到那张表上，得到的只会是
 * 「永远解析不到任何后端」，然后悄悄回落默认档：一个**看起来接线了、实际是死的**通道，比不接更坏。
 *
 * 因此本表是 Composition 期的同一族 token 的注册面：id 由 `memoryStoreCapabilityId` 铸造，
 * 解析走 `@velaros-ai/memory/adapter-kernel` 的三个既有函数（权威单选 / 派生多选 / 全量枚举），
 * **一行新机制都没有**。等记忆后端能由 mod 生命周期装卸时（那时后端随 mod 激活注册），
 * 这里换成对 kernel host 的视图即可，解析侧与调用点不动。
 */
interface DesktopMemoryStoreRegistry extends MemoryStoreCapabilityRegistry {
  /** 注册一个后端档；同 id 重复注册即替换（装配期只跑一次，不做重复注册的诊断游戏）。 */
  register(backend: MemoryStoreBackend): void
  /** 在册后端 id（供 `listRegisteredMemoryStoreBackends` 枚举与诊断面展示）。 */
  readonly backendIds: readonly string[]
}

/** token 对应的服务类型只在宿主注册表读取边界收窄。 */
function readAs<TService extends object>(service?: object): TService | undefined {
  return service as TService | undefined
}

export function createDesktopMemoryStoreRegistry(): DesktopMemoryStoreRegistry {
  const services = new Map<string, MemoryStoreCapabilityService>()
  const ids: string[] = []

  return {
    register(backend) {
      const id = backend.descriptor.id
      if (!ids.includes(id)) ids.push(id)
      services.set(memoryStoreCapabilityId(id), Object.freeze({ backend }))
    },
    get backendIds() {
      return ids
    },
    getOptionalService<TService extends object>(
      token: CapabilityToken<TService>
    ): TService | undefined {
      return readAs<TService>(services.get(token.id))
    },
  }
}
