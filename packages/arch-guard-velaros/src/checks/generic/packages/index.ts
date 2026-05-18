import { dependencyVersionConsistency } from './dependencyVersionConsistency'
import { packageExportsContract } from './packageExportsContract'
import { packageInternalDependencies } from './packageInternalDependencies'
import { packageReadmeSections } from './packageReadmeSections'

const packagesChecks = Object.freeze([
  packageExportsContract,
  packageReadmeSections,
  packageInternalDependencies,
  dependencyVersionConsistency,
])

export {
  dependencyVersionConsistency,
  packageExportsContract,
  packageInternalDependencies,
  packageReadmeSections,
  packagesChecks,
}
