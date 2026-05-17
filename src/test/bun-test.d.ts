// 为 bun:test 模块提供类型声明，仅限测试文件使用。
declare module 'bun:test' {
  import type nodeTest from 'node:test'

  export const test: typeof nodeTest
  export function beforeEach(fn: () => void | Promise<void>): void
  export function afterEach(fn: () => void | Promise<void>): void
  export function beforeAll(fn: () => void | Promise<void>): void
  export function afterAll(fn: () => void | Promise<void>): void
  export const mock: {
    module(specifier: string, factory: () => unknown): void
  }
}
