$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP 'VelarAudit'
New-Item -ItemType Directory -Path $root -Force | Out-Null
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$results = foreach ($profile in @('Lite','Pro')) {
    $install = "$root\Install$profile"
    if (Test-Path $install) { throw "Installation target must be empty: $install" }
    $package = Get-Item "artifacts\desktop\VelarOS-Setup-$profile-$version-x64.exe"
    $started = Start-Process -FilePath $package.FullName -ArgumentList "/S /D=$install" -PassThru -Wait
    if ($started.ExitCode -ne 0) { throw "$profile Setup returned $($started.ExitCode)" }
    $manifest = Get-Content "$install\resources\desktop-profile.json" -Raw | ConvertFrom-Json
    if ($manifest.profile -cne $profile.ToLowerInvariant()) { throw "Unexpected installed profile: $($manifest.profile)" }
    if (!(Test-Path "$install\data" -PathType Container)) { throw 'Setup did not create its data directory' }
    $launchers = @(Get-ChildItem $install -Recurse -Filter node.exe)
    $launcher = Get-Item "$install\resources\electron-node\node.exe"
    $alias = Get-Item "$install\resources\app.asar.unpacked\node_modules\node-win-x64\bin\node.exe"
    if ($launchers.Count -ne 2 -or $launcher.Length -gt 100KB -or $alias.Length -ne $launcher.Length) { throw 'Unexpected Node binaries in installation' }
    if ((Get-FileHash $alias).Hash -ne (Get-FileHash $launcher).Hash) { throw 'Legacy Node path does not contain the same launcher' }
    $runtime = & $launcher.FullName -p 'process.execPath'
    if ($LASTEXITCODE -ne 0 -or $runtime -ine "$install\VelarOS.exe") { throw "Node ran from $runtime" }
    $seed = @(& "$env:SystemRoot\System32\tar.exe" -tf "$install\resources\runtime-seed.tar.gz")
    if ($LASTEXITCODE -ne 0 -or @($seed | Where-Object { $_ -match '(^|/)node(\.exe)?$|^app\.asar\.unpacked/' }).Count) { throw 'Unexpected standalone Node in runtime seed' }
    $env:VELAROS_DATA_ROOT = "$install\data"
    $env:VELAROS_SHARED_DATA_ROOT = "$install\data\shared-smoke"
    $env:VELAR_HOOKS_PORT = '0'
    $launcherSmoke = "$root\launch-smoke.cjs"
    @'
const {spawnSync} = require('node:child_process')
const child = spawnSync(process.argv[2], ['--velaros-mac-launch-smoke-test'], {
  timeout: 180000,
  encoding: 'utf8',
})
console.log(child.stdout, child.stderr)
if (child.error) console.error(child.error)
process.exit(child.status ?? 1)
'@ | Set-Content $launcherSmoke
    $output = & node $launcherSmoke "$install\VelarOS.exe"
    if ($LASTEXITCODE -ne 0 -or ($output -join "`n") -notmatch 'VELAROS_MAC_LAUNCH_SMOKE_OK') { throw "Packaged $profile launch failed: $output" }
    Remove-Item Env:VELAROS_DATA_ROOT,Env:VELAROS_SHARED_DATA_ROOT,Env:VELAR_HOOKS_PORT
    $uninstaller = Get-ChildItem $install -Filter 'Uninstall *.exe'
    if (@($uninstaller).Count -ne 1) { throw 'Setup did not create a unique uninstaller' }
    Set-Content "$install\data\audit-user.txt" "$profile data"
    $removed = Start-Process -FilePath $uninstaller.FullName -ArgumentList "/S _?=$install" -PassThru -Wait
    if ($removed.ExitCode -ne 0 -or (Test-Path "$install\VelarOS.exe") -or (Get-Content "$install\data\audit-user.txt" -Raw).Trim() -ne "$profile data") {
        throw "$profile uninstall did not preserve data and remove the app"
    }
    [pscustomobject]@{
        profile = $profile
        bytes = $package.Length
        sha256 = (Get-FileHash $package).Hash
        nodeLauncherBytes = $launcher.Length
    }
}
ConvertTo-Json -InputObject @($results) | Set-Content "$root\installers.json"
$results | Format-Table -AutoSize
