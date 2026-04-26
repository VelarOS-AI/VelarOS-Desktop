import { createHash } from 'crypto'

class MemoryMutationHelper {
  buildIndexTextHash(indexSource: string): string {
    return createHash('sha1').update(indexSource).digest('hex')
  }
}

const memoryMutationHelper = new MemoryMutationHelper()

export { MemoryMutationHelper, memoryMutationHelper }
