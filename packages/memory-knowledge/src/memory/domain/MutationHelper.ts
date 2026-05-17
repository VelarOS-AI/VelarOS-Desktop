import { createHash } from 'node:crypto'

/** 记忆写入辅助方法。 */
class MemoryMutationHelper {
  /** 对索引输入文本求 hash，用来判断是否需要重建 chunk/embedding。 */
  public buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }
}

/** 单例 helper，避免调用方重复实例化无状态工具类。 */
const memoryMutationHelper = new MemoryMutationHelper()

export { MemoryMutationHelper, memoryMutationHelper }
