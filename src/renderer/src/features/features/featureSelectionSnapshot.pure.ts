import type { FeatureSelection } from '@velaros/ipc'
import { z } from 'zod'

const SnapshotSelection = z
  .object({ id: z.string().min(1), generation: z.string().uuid(), grants: z.array(z.string()) })
  .strict()
const Snapshot = z
  .object({
    features: z.array(SnapshotSelection).optional(),
  })
  .passthrough()

/** 恢复当前草稿与队列的能力选择，保留提交时的安装代次与授权。 */
export function restoreFeatureSelections(value: unknown): FeatureSelection[] {
  return Snapshot.parse(value).features ?? []
}
