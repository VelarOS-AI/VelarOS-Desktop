import type { FeatureSelection } from '@velaros/ipc'
import { z } from 'zod'

const SnapshotSelection = z
  .object({ id: z.string().min(1), generation: z.string().uuid() })
  .strict()
const Snapshot = z
  .object({
    features: z.array(SnapshotSelection).optional(),
  })
  .passthrough()

/** 恢复当前草稿与队列的初始引用，只保留提交时的安装代次。 */
export function restoreFeatureSelections(value: unknown): FeatureSelection[] {
  return Snapshot.parse(value).features ?? []
}
