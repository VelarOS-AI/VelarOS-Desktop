/**
 * Cross-feature building blocks (not domain rules). Prefer importing from here in app code
 * to reduce fragmented hook imports (`ahooks` primitives, monotonic gates, disclosure helpers, etc.).
 *
 * App/feature code should use `useMonotonicAsyncRequest` from here instead of `@/hooks/useMonotonicAsyncRequest`.
 *
 * Do **not** import this module from: `useMonotonicAsyncRequest`,
 * `useDisclosurePresence`, or `@/hooks/ahooks` — those participate in generic's export
 * graph and must keep importing `@/hooks/ahooks` directly to avoid circular deps.
 *
 * Stable i18n/toast hooks intentionally live in `@/hooks/useStableMessaging`; import them
 * directly so the dependency graph cannot route i18n back through this generic barrel.
 */
export {
  useBoolean,
  useClickAway,
  useDebounceFn,
  useEventListener,
  useInterval,
  useLatest,
  useLockFn,
  useMemoizedFn,
  useMount,
  useSetState,
  useTimeout,
  useUnmount,
} from '@/hooks/ahooks'
export { useDisclosurePresence } from '@/hooks/ui/useDisclosurePresence'
export { useTimerScope } from '@/hooks/ui/useTimerScope'
export { useMonotonicAsyncRequest } from '@/hooks/useMonotonicAsyncRequest'
