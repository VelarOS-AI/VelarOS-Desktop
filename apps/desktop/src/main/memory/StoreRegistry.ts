import type { CapabilityToken } from '@velaros-ai/core/kernel/abi'
import {
  memoryStoreCapabilityId,
  type MemoryStoreCapabilityRegistry,
  type MemoryStoreCapabilityService,
} from '@velaros-ai/memory/adapter-kernel'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'

/**
 * 记忆后端的**宿主侧注册表**（§九 9.3 token 族的 Desktop 落点）。
 *
 * 为什么不直接用进程内 `DesktopKernelRuntime`：能力服务是在 `host.start()` 的 activate 里注册的，
 * 而 `start()` 发生在 warmup——比 Composition 装配记忆适配器晚。把解析挂到那张表上，得到的只会是
 * 「永远解析不到任何后端」，然后悄悄回落默认档：一个**看起来接线了、实际是死的**通道，比不接更坏。
 *
 * 因此本表是 Composition 期的同一族 token 的注册面：id 由 `memoryStoreCapabilityId` 铸造，
 * 解析走 `@velaros-ai/memory/adapter-kernel` 的三个既有函数（权威单选 / 派生多选 / 全量枚举），
 * **一行新机制都没有**。等记忆后端能由 mod 生命周期装卸时（那时后端随 mod 激活注册），
 * 这里换成对 kernel host 的视图即可，解析侧与调用点不动。
 */
export interface DesktopMemoryStoreRegistry extends MemoryStoreCapabilityRegistry {
  /** 注册一个后端档；同 id 重复注册即替换（装配期只跑一次，不做重复注册的诊断游戏）。 */
  register(backend: MemoryStoreBackend): void
  /** 在册后端 id（供 `listRegisteredMemoryStoreBackends` 枚举与诊断面展示）。 */
  readonly backendIds: readonly string[]
}

/**
 * 把一个**已经装配好**的后端包成适配器要的解析端口。
 *
 * `mountMemoryAdapter` 只收 `{registry, preference}`、自己再解析一次——它没有「直接收一个后端」
 * 的入口。而叠加编排是宿主的装配决定（谁当权威层、叠哪几个派生索引），必须在递进去之前完成。
 * 于是这里给它一张**只有一格**的表：解析结果只可能是刚装配好的那一个。
 *
 * 为什么不把叠加体塞回 {@link DesktopMemoryStoreRegistry}：那张表回答的是「装了哪些后端」
 * （设置页的诊断面读它），塞进去会让叠加体冒充成一个已注册的后端档。
 */
export function createResolvedMemoryStorePort(backend: MemoryStoreBackend): {
  registry: MemoryStoreCapabilityRegistry
  preference: readonly string[]
} {
  const capabilityId = memoryStoreCapabilityId(backend.descriptor.id)
  const service: MemoryStoreCapabilityService = Object.freeze({ backend })
  return {
    registry: {
      getOptionalService: <TService extends object>(
        token: CapabilityToken<TService>
      ): TService | undefined => (token.id === capabilityId ? readAs<TService>(service) : undefined),
    },
    preference: [backend.descriptor.id],
  }
}

/**
 * token → 服务的类型收窄，**只在这两处发生**。
 *
 * `getOptionalService` 是按服务类型泛型化的（一张表装各种能力），而这两张表只装一种服务。
 * 收窄发生在取值这一刻，且入口是 `object`——调用方给的 token 决定它拿到什么类型，
 * 和真正的 kernel service store 逐字同构。
 */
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
