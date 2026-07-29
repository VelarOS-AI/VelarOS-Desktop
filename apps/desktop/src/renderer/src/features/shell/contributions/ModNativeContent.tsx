import {
  type FunctionComponent,
  lazy,
  type LazyExoticComponent,
  type ReactElement,
  Suspense,
} from 'react'

import type { ModShellNativeModule } from '@velaros/ipc'

import {
  buildShellNativeModuleCacheKey,
  loadShellNativeModule,
} from './modNativeModuleLoader'

/**
 * T3 原生档的**挂载点**（蓝图 §十 10.1 第三档）。
 *
 * 与 T2 的 `ModSandboxFrame` 平行：那边挂 iframe，这边挂真组件。两条铁律在此落地：
 *  - **重件必 lazy**（10.1 铁律②）：`React.lazy` + Blob 动态 `import()`，模块只在贡献真的
 *    要渲染时才求值——壳的首屏预算不该被没装的 mod 抵押；
 *  - **逐贡献错误边界**（铁律③）：本组件**不自带**边界，边界由调用点提供
 *    （面板 → `ShellContributionBoundary`；槽位 → 回落官方实现）。为什么不在这里包一层：
 *    降级目标是调用点的语义（空 / 官方件），挂载点无从知道该降级成什么。
 *
 * `lazy` 组件按缓存键 memo：`lazy()` 每次调用都产出一个新组件类型，直接在渲染里造会让 React
 * 每帧卸载重挂——那既是性能问题，也会让模块的内部状态每帧丢一次。
 */

/** 装载器只保证「取到一个函数」；把它当组件用的收窄发生在这里，且只发生在这里。 */
type ShellNativeComponent = FunctionComponent<Readonly<Record<string, unknown>>>

const lazyComponents = new Map<string, LazyExoticComponent<ShellNativeComponent>>()

function resolveLazyNativeComponent(
  modId: string,
  module: ModShellNativeModule
): LazyExoticComponent<ShellNativeComponent> {
  const key = buildShellNativeModuleCacheKey(modId, module)
  const cached = lazyComponents.get(key)
  if (cached) return cached

  const component = lazy(async () => ({
    default: await loadShellNativeModule<ShellNativeComponent>(modId, module),
  }))
  lazyComponents.set(key, component)
  return component
}

export interface ModNativeContentProps {
  module: ModShellNativeModule
  /** 归属 mod（缓存键 + 审计）。 */
  modId: string
  /** 交给替换件 / 面板件的 props；槽位按 props 契约传，面板档传空对象。 */
  componentProps?: Readonly<Record<string, unknown>>
  /** 装载期占位（槽位可以传官方实现，面板传 null）。 */
  fallback?: ReactElement | null
}

export function ModNativeContent({
  module,
  modId,
  componentProps,
  fallback = null,
}: ModNativeContentProps): ReactElement {
  const NativeComponent = resolveLazyNativeComponent(modId, module)

  return (
    <Suspense fallback={fallback}>
      <NativeComponent {...(componentProps ?? {})} />
    </Suspense>
  )
}
