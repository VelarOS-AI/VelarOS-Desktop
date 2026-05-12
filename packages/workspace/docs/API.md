# API Reference

## `createWorkspace(options)`

```ts
const workspace = await createWorkspace({
  root: process.cwd(),
  corePolicy: {},
  providers: {},
  plugins: [],
})
```

## Workspace methods

```ts
observe(input?)
read(input)
search(input)
listSymbols(path)
resolveTarget(input)
createTaskContext(input)
buildEvidencePack(input)
prepareEdit(input)
applyEdit(input)
validate(input)
rollback(input)
diff(input?)
status()
getJournal()
runBatch(input)
```

## Providers

Providers are external integrations consumed by the kernel.

```ts
PolicyProvider
ApprovalProvider
FileFilterProvider
SecretRedactionProvider
ContextProvider
LoggerProvider
```

The Core consumes provider decisions but does not own the broader Velaros policy or context system.

## Built-in operation types

```text
replace_text
insert_text
delete_text
create_file
delete_file
rename_file
json_patch
custom
```

## Built-in plugins

The default `corePlugin()` registers:

```text
TextAdapter
JsonAdapter
MarkdownAdapter
GenericCodeAdapter
TextPatchStrategy
JsonPatchStrategy
ScopeValidator
PostconditionValidator
```

Set `includeBuiltinPlugins: false` if Velaros wants to provide its own default plugin stack.
