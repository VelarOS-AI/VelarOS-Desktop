abstract class Singleton {
  private static readonly instantiatedTypes = new Set<Function>()

  protected constructor() {
    const singletonType = new.target
    if (!singletonType) {
      return
    }

    if (Singleton.instantiatedTypes.has(singletonType)) {
      throw new Error(
        `${singletonType.name} is a singleton and has already been instantiated. Import the exported instance instead of calling new ${singletonType.name}().`
      )
    }

    Singleton.instantiatedTypes.add(singletonType)
  }
}

export { Singleton }
