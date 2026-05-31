const DefaultSessionSearchLimit = 20
const MaxSessionSearchLimit = 50
const KeywordCandidateLimit = 80
const MatchesPerSession = 3
const SessionListCacheTtlMs = 5_000
const CandidateEmbedTextMaxChars = 600
const SnippetMaxChars = 180
/** 候选 embedding 进程内缓存的 LRU 上限，避免长时间高频搜索无限增长。 */
const EmbeddingCacheLimit = 512

/** 与 MemoryConfig 对齐的混合搜索权重。 */
const SessionSearchVectorWeight = 0.82
const SessionSearchTextWeight = 0.18

export {
  CandidateEmbedTextMaxChars,
  DefaultSessionSearchLimit,
  EmbeddingCacheLimit,
  KeywordCandidateLimit,
  MatchesPerSession,
  MaxSessionSearchLimit,
  SessionListCacheTtlMs,
  SessionSearchTextWeight,
  SessionSearchVectorWeight,
  SnippetMaxChars,
}
