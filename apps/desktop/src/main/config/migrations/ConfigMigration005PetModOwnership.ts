import { isBoolean, isFiniteNumber, isPlainObject, isString } from '@velaros-ai/core'

import { PetModId, PetModSettingKey } from '@shared/pet/PetMod'

import type { ConfigMigration } from './MigrationTypes'

type Scalar = boolean | string | number

function setMissing(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
  guard: (candidate: unknown) => candidate is Scalar
): void {
  if (!(key in target) && guard(value)) target[key] = value
}

const isStringScalar = (value: unknown): value is string => isString(value)
const isBooleanScalar = (value: unknown): value is boolean => isBoolean(value)
const isNumberScalar = (value: unknown): value is number => isFiniteNumber(value)

/**
 * 005 —— 桌宠配置从 System 退出，归入 `mods.velaros.pet.*`。
 *
 * 只复制存量叶子、不删除旧块：新运行态只读 mod 分片，旧值作为回滚/取证材料保留；目标分片已经
 * 有值时绝不覆盖，那代表用户已在新 owner 上作过更晚的选择。
 */
export const PetModOwnershipConfigMigration: ConfigMigration = {
  version: 5,
  name: 'pet_mod_ownership',
  migrate: (store) => {
    const mods = isPlainObject(store.mods) ? store.mods : {}
    const shard = isPlainObject(mods[PetModId]) ? { ...mods[PetModId] } : {}
    const proactive = store.system?.proactiveCompanion
    const realtime = store.system?.realtimeAudio

    setMissing(shard, PetModSettingKey.proactiveEnabled, proactive?.enabled, isBooleanScalar)
    setMissing(
      shard,
      PetModSettingKey.proactiveVoiceEnabled,
      proactive?.voiceEnabled,
      isBooleanScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveObserveMemory,
      proactive?.observeMemory,
      isBooleanScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveQuietHoursEnabled,
      proactive?.quietHoursEnabled,
      isBooleanScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveQuietHoursStart,
      proactive?.quietHoursStart,
      isNumberScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveQuietHoursEnd,
      proactive?.quietHoursEnd,
      isNumberScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveDailyInterruptionLimit,
      proactive?.dailyInterruptionLimit,
      isNumberScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveGlobalCooldownMinutes,
      proactive?.globalCooldownMinutes,
      isNumberScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveTopicCooldownMinutes,
      proactive?.topicCooldownMinutes,
      isNumberScalar
    )
    setMissing(
      shard,
      PetModSettingKey.proactiveUpcomingTaskLeadMinutes,
      proactive?.upcomingTaskLeadMinutes,
      isNumberScalar
    )

    setMissing(shard, PetModSettingKey.realtimeEnabled, realtime?.enabled, isBooleanScalar)
    setMissing(shard, PetModSettingKey.realtimeProvider, realtime?.provider, isStringScalar)
    setMissing(
      shard,
      PetModSettingKey.realtimeOpenAIBaseURL,
      realtime?.providers?.openai?.baseURL,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeOpenAIModel,
      realtime?.providers?.openai?.model,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeOpenAIVoice,
      realtime?.providers?.openai?.voice,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeOpenAIReasoningEffort,
      realtime?.providers?.openai?.reasoningEffort,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeGoogleBaseURL,
      realtime?.providers?.google?.baseURL,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeGoogleModel,
      realtime?.providers?.google?.model,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeGoogleVoice,
      realtime?.providers?.google?.voice,
      isStringScalar
    )
    setMissing(
      shard,
      PetModSettingKey.realtimeGoogleReasoningEffort,
      realtime?.providers?.google?.reasoningEffort,
      isStringScalar
    )

    return { ...store, mods: { ...mods, [PetModId]: shard } }
  },
}
