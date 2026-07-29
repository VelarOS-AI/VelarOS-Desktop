import * as React from 'react'
import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import * as ReactJsxRuntime from 'react/jsx-runtime'

import type { ModShellNativeModule } from '@velaros/ipc'

/**
 * T3 原生档的**装载机制**（蓝图 §十 10.1 第三档 / 10.5 铁律3）。
 *
 * 一句话形态：**主进程读盘 → 快照下发源码 → 渲染侧 Blob URL 动态 `import()`**。
 *
 * 三条红线，逐条对应一个被否掉的替代方案：
 *  ① **不 eval 字符串**（`eval` / `new Function` / `<script>` 注入一律不用）。
 *     为什么：那三种写法都会把模块正文摊进壳的词法环境，模块作用域、严格模式、CSP 归类
 *     全部糊掉——「装了个 mod」与「注入了一段脚本」在事后审计里将无法区分。
 *     动态 `import()` 走的是浏览器自己的模块管线：独立作用域、独立 realm 记账、可缓存可回收。
 *  ② **不开渲染层读 pack 文件的 IPC**（10.11 判决5 同理）。源码随 `listMods()` 快照下发，
 *     越界防护只在主进程做一次；第二条跨进程读盘通道 = 第二组越界面，最弱那份决定水位。
 *  ③ **逐贡献错误边界 + 崩溃不拖垮壳**：本文件只负责「拿到组件」，装载失败一律抛
 *     {@link AppError}，由挂载点的错误边界降级（面板 → 空，槽位 → 回落官方实现）。
 *
 * **共享运行时桥**（{@link ShellNativeModuleRuntimeGlobal}）：T3 模块是自包含产物，`react` /
 * `react/jsx-runtime` 作为 external 打到全局桥上取——两份 React 实例会让 hooks 当场炸，
 * 而 Blob 模块无法参与宿主的 import map。桥是**封闭且版本化**的（`apiVersion`），
 * 加一个字段就等于对外冻结一处壳内部形状。
 */

const log = Log.tag('mod-native-module')

/** 共享运行时桥的全局名（mod 构建产物按此名把 react 打成 external）。 */
export const ShellNativeModuleRuntimeGlobalName = '__VELAROS_SHELL_RUNTIME__'

/**
 * 桥的版本。
 *
 * 与 `engines.shell` 同性质：桥里多一个导出，就多一处壳内部形状对外冻结，因此加东西走契约评审。
 */
export const ShellNativeModuleRuntimeApiVersion = 1

export interface ShellNativeModuleRuntimeGlobal {
  apiVersion: number
  react: typeof React
  jsxRuntime: typeof ReactJsxRuntime
}

/**
 * 装好共享运行时桥。
 *
 * 幂等：重复调用不换对象（换了会让已装载模块与新模块拿到两个桥）。在装载前调用，
 * 因为 Blob 模块求值时就要取到它。
 */
export function ensureShellNativeModuleRuntime(): ShellNativeModuleRuntimeGlobal {
  const host = globalThis as Record<string, unknown>
  const existing = host[ShellNativeModuleRuntimeGlobalName]
  if (existing) return existing as ShellNativeModuleRuntimeGlobal

  const runtime: ShellNativeModuleRuntimeGlobal = Object.freeze({
    apiVersion: ShellNativeModuleRuntimeApiVersion,
    react: React,
    jsxRuntime: ReactJsxRuntime,
  })
  host[ShellNativeModuleRuntimeGlobalName] = runtime
  return runtime
}

/**
 * 装载缓存键。
 *
 * 带**源码指纹**：mod 升级后同一个 `moduleId` 的正文变了必须重装，否则用户会看到旧版组件，
 * 而「重启才生效」正是 mod 化要消灭的东西。指纹用长度 + 轻量哈希，不引密码学依赖——
 * 这里防的是「内容变了没换键」，不是防碰撞攻击（源码已经过主进程的信任级门）。
 */
export function buildShellNativeModuleCacheKey(
  modId: string,
  module: ModShellNativeModule
): string {
  let hash = 0
  for (let index = 0; index < module.source.length; index += 1) {
    hash = (Math.imul(hash, 31) + module.source.charCodeAt(index)) | 0
  }
  return `${modId}::${module.moduleId}::${module.exportName ?? 'default'}::${module.source.length}::${(hash >>> 0).toString(36)}`
}

/**
 * T3 模块导出的统一签名 —— **一个函数**。
 *
 * 渲染档取到的是 React 组件，`code-handler` 取到的是 handler；两者在类型层都只是「函数」，
 * 各自的调用点再按自己的契约收窄（组件 props 契约 / handler 上下文）。装载器不替调用点
 * 假设是哪一种——它只保证「取到了一个可调用的东西」。
 */
export type ShellNativeExport = (...args: readonly never[]) => unknown

/**
 * 从模块命名空间里取导出。
 *
 * 纯函数（构造级探针直驱）：取不到 / 取到的不是函数一律抛——一个「装上了但什么都没有」的
 * 槽位替换件比拒载更难查。
 */
export function resolveShellNativeModuleExport(
  namespace: unknown,
  module: ModShellNativeModule
): ShellNativeExport {
  const exportName = module.exportName ?? 'default'
  if (typeof namespace !== 'object' || namespace === null) {
    throw new AppError('VALIDATION', `T3 模块「${module.moduleId}」没有导出任何东西`)
  }
  const candidate = (namespace as Record<string, unknown>)[exportName]
  if (typeof candidate !== 'function') {
    throw new AppError(
      'VALIDATION',
      `T3 模块「${module.moduleId}」的导出「${exportName}」不是组件 / 函数`
    )
  }
  return candidate as ShellNativeExport
}

/** 模块正文 → 模块命名空间。Blob URL 用完即撤，不给壳留一串泄漏的对象 URL。 */
async function importModuleSource(source: string, moduleId: string): Promise<unknown> {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
  try {
    return await import(/* @vite-ignore */ url)
  } catch (error) {
    throw new AppError(
      'VALIDATION',
      `T3 模块「${moduleId}」装载失败：${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 已装载模块（键见 {@link buildShellNativeModuleCacheKey}）；同一模块只求值一次。 */
const loadedModules = new Map<string, Promise<ShellNativeExport>>()

/**
 * 装载一个 T3 模块导出。
 *
 * 泛型收窄由**调用点**给（渲染档收成组件、`code-handler` 收成 handler）：装载器只保证
 * 「取到了一个可调用的东西」，它不该假装知道那是组件还是回调。
 *
 * 缓存的是 **Promise** 而不是结果：同一帧里多个贡献引用同一模块时只会发起一次求值，
 * 失败的 Promise 也留在表里——一个坏模块不该在每次重渲染时重跑一遍装载。
 */
export function loadShellNativeModule<TExport extends ShellNativeExport = ShellNativeExport>(
  modId: string,
  module: ModShellNativeModule
): Promise<TExport> {
  const key = buildShellNativeModuleCacheKey(modId, module)
  const cached = loadedModules.get(key)
  if (cached) return cached as Promise<TExport>

  ensureShellNativeModuleRuntime()
  const pending = importModuleSource(module.source, module.moduleId)
    .then((namespace) => resolveShellNativeModuleExport(namespace, module))
    .catch((error: unknown) => {
      log.warn('mod_native_module_load_failed', {
        modId,
        moduleId: module.moduleId,
        error: error instanceof Error ? error.message : String(error),
      })
      throw error
    })
  loadedModules.set(key, pending)
  return pending as Promise<TExport>
}
