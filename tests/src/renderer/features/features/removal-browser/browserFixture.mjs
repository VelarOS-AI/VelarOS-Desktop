export const fixturePath = '/tests/src/renderer/features/features/removal-browser/index.html'
export const boundaryModules = {
  '@/ipc': `
    export const resolveDroppedFilePath = () => '';
    export const rendererIpc = { publicApi: {
      list: () => window.featureRemovalProof.request('api-list'),
      issue: (input) => window.featureRemovalProof.request('api-issue', input),
      setScopes: (input) => window.featureRemovalProof.request('api-scopes', input),
      revoke: (id) => window.featureRemovalProof.request('api-revoke', id),
    }, system:{pickDirectory:()=>window.featureRemovalProof.request('pick')},settings: {
      refreshFeatureDistributions: () => window.featureRemovalProof.refreshDistributions(),
      getInstallProgress: () => window.featureRemovalProof.getInstallProgress(),
      onInstallProgress: (listener) => window.featureRemovalProof.subscribeProgress(listener),
      setFeatureDownloadPaused: (requestId, paused) => window.featureRemovalProof.request('pause', {requestId, paused}),
      installFeature: input=>window.featureRemovalProof.request('install',input),
      setFeatureEnabled: (id, enabled) => window.featureRemovalProof.request('enabled', {id, enabled}),
      listFeatures: () => window.featureRemovalProof.request('list'),
      readFeatureInstructions: selection => window.featureRemovalProof.request('instructions', selection),
      onFeaturesChanged: listener => window.featureRemovalProof.subscribe(listener),
      removeFeature: id => window.featureRemovalProof.request('remove', id),
    } };
  `,
  '@/runtime/account/CloudAccountContext': `
    import { useSyncExternalStore } from 'react'
    export function useCloudAccount() {
      const proof = window.featureRemovalProof
      return {state: useSyncExternalStore(proof.subscribeAccount, proof.account)}
    }`,
  '@/contexts/GlobalMessageContext':
    'export const useGlobalMessage = () => window.featureRemovalProof.message;',
}
