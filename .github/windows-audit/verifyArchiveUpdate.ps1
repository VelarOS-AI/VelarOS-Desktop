$ErrorActionPreference = 'Stop'
$root = Join-Path $env:RUNNER_TEMP 'VelarAudit'
New-Item -ItemType Directory -Path $root -Force | Out-Null
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$source = 'src/main/infrastructure/native/WindowsArchiveUpdater.ts'
$tar = "$env:SystemRoot\System32\tar.exe"
foreach ($profile in @('Lite','Pro')) {
    $archive = (Get-Item "artifacts\desktop\VelarOS-$profile-$version-win-x64.zip").FullName
    $target = New-Item -ItemType Directory "$root\unpacked-$profile"
    & $tar -xf $archive -C $target.FullName
    if ($LASTEXITCODE) { throw "Failed to extract packaged $profile" }
    $arguments = @('scripts/build/verifyWindowsArchiveUpdate.mjs', $target.FullName, $archive, $source)
    if ($profile -ceq 'Pro') { $arguments += 'on-quit' }
    node @arguments
    if ($LASTEXITCODE) { throw "Native archive update failed for $profile" }
}
