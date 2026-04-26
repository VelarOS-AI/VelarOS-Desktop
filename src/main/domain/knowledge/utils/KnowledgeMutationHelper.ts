import { createHash } from 'crypto'

class KnowledgeMutationHelper {
  buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }
}

const knowledgeMutationHelper = new KnowledgeMutationHelper()

export { KnowledgeMutationHelper, knowledgeMutationHelper }
