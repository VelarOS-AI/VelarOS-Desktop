import { createHash } from 'crypto'

/** 知识写入辅助方法。 */
class KnowledgeMutationHelper {
  /** 对索引输入文本求 hash，用来判断知识文档是否需要重建索引。 */
  buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }
}

/** 单例 helper，供需要无状态 hash 工具的调用方复用。 */
const knowledgeMutationHelper = new KnowledgeMutationHelper()

export { KnowledgeMutationHelper, knowledgeMutationHelper }
