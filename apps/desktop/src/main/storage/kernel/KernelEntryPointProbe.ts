import { existsSync } from 'node:fs'

/**
 * Kernel 进程入口是否存在。
 *
 * 有界探测：只对给定的单个路径做存在性判断，不读内容、不遍历、不写入。
 * 启动器据此在入口缺失时给出可读提示，而不是让子进程静默起不来。
 */
function kernelEntryPointExists(entryPoint: string): boolean {
  return existsSync(entryPoint)
}

export { kernelEntryPointExists }
