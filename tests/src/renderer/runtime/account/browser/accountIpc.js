import { AppError } from '@velaros-ai/velaros/core/error'

const requests = []
const snapshots = new Set()
const invalidations = new Set()

function request(method, input) {
  const receipt = Promise.withResolvers()
  requests.push({ id: requests.length, method, input, receipt })
  return receipt.promise
}

export const accountIpc = {
  getCloudAccountSnapshot: () => request('snapshot'),
  getPublicModelCostCatalog: () => request('pricing'),
  signInCloudAccount: (input) => request('sign-in', input),
  signInCloudAccountWithGoogle: () => request('google'),
  signOutCloudAccount: () => request('sign-out'),
  getCloudAccountRewards: () => request('rewards'),
  updateCloudManagedModelSelection: (input) => request('model', input),
  submitCloudAccountFeedback: (input) => request('feedback', input),
  openCloudWebsitePage: (input) => request('website', input),
  openCloudAccountPage: (input) => request('account-page', input),
  onCloudAccountSnapshotChanged: (listener) => {
    snapshots.add(listener)
    return () => snapshots.delete(listener)
  },
  onCloudAccountSessionInvalidated: (listener) => {
    invalidations.add(listener)
    return () => invalidations.delete(listener)
  },
}

export const accountIpcProof = {
  requests: () => requests.map(({ id, method, input }) => ({ id, method, input })),
  succeed: (id, data) => requests[id].receipt.resolve({ ok: true, data }),
  fail: (id, code) => requests[id].receipt.resolve({ ok: false, error: new AppError(code, code) }),
  snapshot: (value) => snapshots.forEach((listener) => listener(value)),
  invalidate: (reason) => invalidations.forEach((listener) => listener({ reason })),
  subscriptions: () => ({ snapshots: snapshots.size, invalidations: invalidations.size }),
}
