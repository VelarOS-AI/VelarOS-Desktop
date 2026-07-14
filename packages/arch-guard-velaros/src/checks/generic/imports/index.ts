import { forbiddenImports } from './forbiddenImports'
import { layerBoundaries } from './layerBoundaries'
import { requireBarrelImports } from './requireBarrelImports'

const importsChecks = Object.freeze([forbiddenImports, layerBoundaries, requireBarrelImports])

export { forbiddenImports, importsChecks, layerBoundaries, requireBarrelImports }
