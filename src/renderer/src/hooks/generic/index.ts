/**
 * Cross-feature building blocks (not domain rules). Prefer importing from here in app code
 * to reduce fragmented hook imports (`ahooks` primitives, stable i18n/toast, monotonic gates, etc.).
 *
 * App/feature code should use `useMonotonicAsyncRequest` from here instead of `@hooks/useMonotonicAsyncRequest`.
 *
 * Do **not** import this module from: `useStableMessaging`, `useMonotonicAsyncRequest`,
 * `useDisclosurePresence`, or `@hooks/ahooks` — those participate in generic's export
 * graph and must keep importing `@hooks/ahooks` directly to avoid circular deps.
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
} from '@hooks/ahooks'

export { useMonotonicAsyncRequest } from '@hooks/useMonotonicAsyncRequest'
export { useDisclosurePresence } from '@hooks/ui/useDisclosurePresence'
export {
  useStableGlobalMessageTranslate,
  useStableGlobalMessageWithProvidedT,
  useStableTranslate,
} from '@hooks/useStableMessaging'
