import { prepareSkillCapture as capture } from '@velaros-ai/host-runtime/SkillCapture'
import { indexSkillDocuments } from '../../infrastructure/storage/SkillDocuments'

export function prepareSkillCapture(options: Omit<Parameters<typeof capture>[0], 'existing'>) {
  return capture({
    ...options,
    existing: async (signal) =>
      (await indexSkillDocuments(options.root, 'global', signal)).map((d) => d.name),
  })
}
