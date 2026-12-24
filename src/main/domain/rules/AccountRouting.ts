import {
  normalizeBaseUrl,
  normalizeWebsiteOrigin,
  EmbeddedCloudBaseUrl,
} from '@velaros-ai/host-runtime/CloudRouting'
import { VelarOSWebsiteOrigins } from '@velaros-ai/host-runtime/OfficialWebsite'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { CloudDeployment } from '../types/AccountTypes'
/** 部署入口与签名路由使用相同地址规则；显式 Cloud 覆盖独立于内置回落地址。 */
export function readCloudDeployment(
  variables: Readonly<Record<string, string | undefined>>
): CloudDeployment {
  const market = variables.VELAROS_MARKET ?? 'auto'
  if (market !== 'auto' && market !== 'cn' && market !== 'global') {
    throw new AppError('VALIDATION', 'VELAROS_MARKET must be auto, cn or global.')
  }
  const override = variables.VELAROS_CLOUD_URL?.trim()
  const overrideBaseUrl = override ? normalizeBaseUrl(override) : undefined
  return {
    market,
    websiteOrigin: normalizeWebsiteOrigin(
      variables.VELAROS_WEBSITE_URL?.trim() || VelarOSWebsiteOrigins.cn
    ),
    cloudBaseUrl: overrideBaseUrl ?? EmbeddedCloudBaseUrl,
    overrideBaseUrl,
  }
}
