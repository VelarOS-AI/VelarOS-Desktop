import {
  createBrowserBundledModDefinition as createPlatformBrowserBundledModDefinition,
} from '@velaros-ai/browser/composition/mod'


/** Desktop 只持有 Platform Browser Mod 的装配适配；定义与身份仍由公开包拥有。 */
export { BrowserModId } from './identity'

export function createBrowserBundledModDefinition() {
  return createPlatformBrowserBundledModDefinition()
}
