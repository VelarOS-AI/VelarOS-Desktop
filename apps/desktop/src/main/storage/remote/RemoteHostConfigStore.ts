import { readFile } from 'node:fs/promises'

import { z } from 'zod'

import { storagePathService } from '../core/PathService'

/**
 * 一台已登记的远程能力节点。
 *
 * `url` 指向目标机器上 `velaros serve` 暴露的节点地址。**建议只填私有覆盖网（Tailscale /
 * WireGuard）地址**：本传输在应用层做设备密钥认证，但不自建 TLS，网络层的加密与隔离由覆盖网承担。
 */
export interface RemoteHostDefinition {
  readonly id: string
  readonly label: string
  readonly url: string
  readonly enabled: boolean
}

const RemoteHostDefinitionSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z\d-]*$/u),
  label: z.string().min(1),
  url: z.string().regex(/^wss?:\/\//u),
  enabled: z.boolean().default(false),
})

const RemoteHostConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  hosts: z.array(RemoteHostDefinitionSchema).default([]),
})

/**
 * 读取远程主机登记表。
 *
 * 缺席与损坏都回空表：一份读不懂的配置绝不能被"尽力解释"成半张表，否则用户会在不知情的
 * 情况下连上一台他以为已经删掉的机器。
 */
export async function loadRemoteHostDefinitions(
  statePath: string = storagePathService.getRemoteHostConfigPath()
): Promise<readonly RemoteHostDefinition[]> {
  let raw: string
  try {
    raw = await readFile(statePath, 'utf8')
  } catch {
    return []
  }
  try {
    return RemoteHostConfigSchema.parse(JSON.parse(raw) as unknown).hosts
  } catch {
    return []
  }
}
