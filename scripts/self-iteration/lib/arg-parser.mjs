function parseFlagArgs(argv, options, specs, config = {}) {
  const startIndex = config.startIndex ?? 0
  const label = config.label ?? 'argument'
  const byFlag = new Map()

  for (const spec of specs) {
    for (const flag of spec.flags) {
      byFlag.set(flag, spec)
    }
  }

  for (let index = startIndex; index < argv.length; index += 1) {
    const raw = argv[index]
    const equalIndex = raw.indexOf('=')
    const flag = equalIndex === -1 ? raw : raw.slice(0, equalIndex)
    const inlineValue = equalIndex === -1 ? undefined : raw.slice(equalIndex + 1)
    const spec = byFlag.get(flag)
    if (!spec) {
      throw new Error(`Unknown ${label}: ${raw}`)
    }

    const takesValue = spec.kind === 'string' || spec.kind === 'number' || spec.kind === 'array-string'
    if (!takesValue && inlineValue !== undefined) {
      throw new Error(`${flag} does not accept an inline value.`)
    }

    const value = takesValue
      ? inlineValue ?? readNextArg(argv, flag, () => {
          index += 1
          return argv[index]
        })
      : undefined

    applyFlagSpec(options, spec, value)
  }

  return options
}

function readNextArg(argv, flag, next) {
  const value = next()
  if (value === undefined) {
    throw new Error(`${flag} requires a value.`)
  }
  return value
}

const FlagSpecAppliers = {
  string: (options, spec, value) => {
    options[spec.key] = value
  },
  number: (options, spec, value) => {
    options[spec.key] = Number(value)
  },
  'array-string': (options, spec, value) => {
    options[spec.key].push(value)
  },
  boolean: (options, spec) => {
    options[spec.key] = spec.value ?? true
  },
  const: (options, spec) => {
    options[spec.key] = spec.value
  },
  custom: (options, spec) => {
    spec.apply(options)
  },
}

function applyFlagSpec(options, spec, value) {
  const apply = FlagSpecAppliers[spec.kind]
  if (!apply) throw new Error(`Unsupported flag spec kind: ${spec.kind}`)
  apply(options, spec, value)
}

function booleanFlag(flags, key, value = true) {
  return { flags, key, kind: 'boolean', value }
}

function stringFlag(flags, key) {
  return { flags, key, kind: 'string' }
}

function numberFlag(flags, key) {
  return { flags, key, kind: 'number' }
}

function arrayStringFlag(flags, key) {
  return { flags, key, kind: 'array-string' }
}

function constFlag(flags, key, value) {
  return { flags, key, kind: 'const', value }
}

function customFlag(flags, apply) {
  return { flags, kind: 'custom', apply }
}

export {
  arrayStringFlag,
  booleanFlag,
  constFlag,
  customFlag,
  numberFlag,
  parseFlagArgs,
  stringFlag,
}
