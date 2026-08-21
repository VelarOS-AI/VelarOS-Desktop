import {
  createProjectBundledModDefinition as createPlatformProjectBundledModDefinition,
} from '@velaros-ai/project/composition'


/** Desktop 只持有 Platform Project Mod 的装配适配；定义与身份仍由公开包拥有。 */
export { ProjectModId } from './identity'

export function createProjectBundledModDefinition() {
  return createPlatformProjectBundledModDefinition()
}
