param(
    [string]$Repo = '',
    [string]$Scope = '',
    [ValidateSet('auto', 'python', 'java')][string]$Language = 'auto',
    [int]$Port = 8765,
    [switch]$NoBrowser
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$projectPython = Join-Path $PSScriptRoot '.conda\python.exe'
if (-not (Test-Path -LiteralPath $projectPython)) {
    throw '缺少项目 Python 环境。请先运行 conda create --prefix ./.conda --override-channels -c conda-forge python=3.12 -y'
}
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist\index.html'))) {
    throw '缺少前端构建，请先运行 npm ci 和 npm run build。'
}
$serverArgs = @('-m', 'backend.server', '--port', "$Port", '--language', $Language.ToLowerInvariant())
if ($Repo) { $serverArgs += @('--repo', $Repo, '--scope', $Scope) }
if (-not $NoBrowser) { $serverArgs += '--open' }
& $projectPython @serverArgs
