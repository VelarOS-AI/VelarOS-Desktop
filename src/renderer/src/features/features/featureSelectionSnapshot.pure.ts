import type { FeatureSelection } from '@velaros/ipc'
import { z } from 'zod'

const SnapshotSelection = z
  .object({ id: z.string().min(1), generation: z.string().uuid(), grants: z.array(z.string()) })
  .strict()
const LegacySelection = z
  .object({ name: z.string().min(1), generation: z.string().uuid(), grants: z.array(z.string()) })
  .strict()
const Snapshot = z
  .object({
    features: z.array(SnapshotSelection).optional(),
    skills: z.array(LegacySelection).optional(),
  })
  .passthrough()

/** 旧草稿与队列只迁移字段名称，安装代次和授权逐字保留；新选择优先。 */
export function restoreFeatureSelections(value: unknown): FeatureSelection[] {
  const stored = Snapshot.parse(value)
  return (
    stored.features ??
    stored.skills?.map((item) => ({
      id: item.name,
      generation: item.generation,
      grants: [...item.grants],
    })) ??
    []
  )
}
