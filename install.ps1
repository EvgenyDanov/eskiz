#Requires -Version 5.1
[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$NoInstall
)

$ErrorActionPreference = 'Stop'
$minimum = [version]'22.13.0'
function Find-Node {
    $node = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $npm = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $node -or -not $npm) { return $null }
    $version = (& $node.Source --version 2>$null)
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v(\d+\.\d+\.\d+)$') { return $null }
    if ([version]$Matches[1] -lt $minimum) { return $null }
    $npmVersion = (& $npm.Source --version 2>$null)
    if ($LASTEXITCODE -ne 0 -or $npmVersion -notmatch '^\d+\.\d+\.\d+') { return $null }
    return @{ Node = $version; Npm = $npmVersion; NpmPath = $npm.Source }
}

Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not (Test-Path -LiteralPath 'package.json' -PathType Leaf) -or -not (Test-Path -LiteralPath 'package-lock.json' -PathType Leaf)) {
        throw 'Не найдены package.json и package-lock.json. Запускайте скрипт из комплекта ЭСКИЗ.'
    }
    $runtime = Find-Node
    if (-not $runtime) {
        if ($NoInstall) { throw 'Нужны Node.js версии 22.13.0 или новее и npm. Установка отключена параметром -NoInstall.' }
        $winget = Get-Command winget.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $winget) {
            throw 'Установите Node.js LTS с https://nodejs.org/en/download, откройте новый PowerShell и повторите запуск. В этой системе WinGet не найден.'
        }
        if ($DryRun) {
            Write-Host 'Будет установлен официальный Node.js LTS командой winget install --id OpenJS.NodeJS.LTS --exact --source winget.'
        } else {
            Write-Host 'Установка официального Node.js LTS через WinGet...'
            & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --accept-package-agreements --accept-source-agreements
            $installCode = $LASTEXITCODE
            # WinGet may install "Program Files\nodejs", but the current shell
            # does not automatically receive a newly registered PATH.
            $paths = @()
            if ($env:ProgramFiles) { $paths += (Join-Path $env:ProgramFiles 'nodejs') }
            $paths += @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path)
            $env:Path = ($paths | Where-Object { $_ }) -join ';'
            $runtime = Find-Node
            if ($installCode -ne 0 -or -not $runtime) {
                throw "WinGet не завершил настройку Node.js (код $installCode). Обновите Node.js LTS через WinGet или https://nodejs.org/en/download, откройте новый PowerShell и повторите запуск."
            }
        }
    }
    if ($runtime) { Write-Host "Node.js $($runtime.Node), npm $($runtime.Npm)." }
    if ($DryRun) {
        Write-Host 'Проверочный режим: npm ci и npm run doctor не выполнялись; изменений нет.'
        return
    }
    Write-Host 'Установка зависимостей ЭСКИЗ из package-lock.json...'
    & $runtime.NpmPath ci
    if ($LASTEXITCODE -ne 0) { throw "npm ci завершился с кодом $LASTEXITCODE." }
    & $runtime.NpmPath run doctor
    if ($LASTEXITCODE -ne 0) { throw "Проверка doctor обнаружила проблему (код $LASTEXITCODE)." }
    Write-Host 'ЭСКИЗ готов к настройке. Сервер не запущен. Перед запуском настройте .env по INSTALL.md.'
} finally {
    Pop-Location
}
