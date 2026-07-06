/**
 * 会话转交种子存储：批准转交后，把「续跑简报 + 目标成员会话 id + 是否自动发送」落到 localStorage，
 * 由新会话的组合器桥（useSessionHandoffAutorun）在挂载/激活时取用并自动提交。
 *
 * 这是既有 workbenchChatDraftHandoff「写→take-on-mount→投喂」模式的会话级泛化版：
 * 用 Record<targetMemberSessionId, seed> 支持多个待转交种子，各自被对应会话认领。
 */
import { createLocalStorageJsonStore } from '@utils/storage'

export const SESSION_HANDOFF_SEED_STORAGE_KEY = 'velaros.session-handoff-seed.v1'
const DEFAULT_SEED_MAX_AGE_MS = 5 * 60_000

export interface SessionHandoffSeed {
  id: string
  targetMemberSessionId: string
  sourceSessionId: string
  prompt: string
  autorun: boolean
  createdAt: number
}

type SessionHandoffSeedMap = Record<string, SessionHandoffSeed>

function normalizeSeed(value: unknown): Nullable<SessionHandoffSeed> {
  if (!value || !isObject(value)) return null

  const parsed = value as Partial<SessionHandoffSeed>
  if (
    !isNonBlankString(parsed.id) ||
    !isNonBlankString(parsed.targetMemberSessionId) ||
    !isNonBlankString(parsed.sourceSessionId) ||
    !isString(parsed.prompt) ||
    !isNumber(parsed.createdAt)
  )
    return null

  return {
    id: parsed.id,
    targetMemberSessionId: parsed.targetMemberSessionId,
    sourceSessionId: parsed.sourceSessionId,
    prompt: parsed.prompt,
    autorun: parsed.autorun === true,
    createdAt: parsed.createdAt,
  }
}

function normalizeSeedMap(value: unknown): SessionHandoffSeedMap {
  if (!value || !isObject(value)) return {}

  const result: SessionHandoffSeedMap = {}
  for (const [key, entry] of Object.entries(value)) {
    const seed = normalizeSeed(entry)
    if (seed && seed.targetMemberSessionId === key) result[key] = seed
  }
  return result
}

const sessionHandoffSeedStore = createLocalStorageJsonStore<SessionHandoffSeedMap>({
  key: SESSION_HANDOFF_SEED_STORAGE_KEY,
  fallback: {},
  normalize: normalizeSeedMap,
})

function createSeedId(): string {
  return `handoff-seed-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function writeSessionHandoffSeed(input: {
  targetMemberSessionId: string
  sourceSessionId: string
  prompt: string
  autorun: boolean
}): Nullable<SessionHandoffSeed> {
  const prompt = input.prompt.trim()
  if (!prompt || !input.targetMemberSessionId.trim()) return null

  const seed: SessionHandoffSeed = {
    id: createSeedId(),
    targetMemberSessionId: input.targetMemberSessionId,
    sourceSessionId: input.sourceSessionId,
    prompt,
    autorun: input.autorun,
    createdAt: Date.now(),
  }
  sessionHandoffSeedStore.update((current) => ({
    ...pruneStaleSeeds(current),
    [seed.targetMemberSessionId]: seed,
  }))
  return seed
}

/** 认领并移除某个会话的转交种子；过期或不存在返回 null。 */
export function takeSessionHandoffSeed(
  targetMemberSessionId: string,
  now = Date.now(),
  maxAgeMs = DEFAULT_SEED_MAX_AGE_MS
): Nullable<SessionHandoffSeed> {
  const id = targetMemberSessionId.trim()
  if (!id) return null

  let taken: Nullable<SessionHandoffSeed> = null
  sessionHandoffSeedStore.update((current) => {
    const pruned = pruneStaleSeeds(current, now, maxAgeMs)
    const seed = pruned[id]
    if (!seed) return pruned

    const { [id]: _removed, ...rest } = pruned
    taken = now - seed.createdAt <= maxAgeMs ? seed : null
    return rest
  })
  return taken
}

function pruneStaleSeeds(
  map: SessionHandoffSeedMap,
  now = Date.now(),
  maxAgeMs = DEFAULT_SEED_MAX_AGE_MS
): SessionHandoffSeedMap {
  const result: SessionHandoffSeedMap = {}
  for (const [key, seed] of Object.entries(map)) {
    if (now - seed.createdAt <= maxAgeMs) result[key] = seed
  }
  return result
}
