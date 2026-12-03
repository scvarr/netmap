param(
    [string]$Results = 'lab/tech-01/results/LAB-03A/REV-01',
    [string]$Inputs = 'lab/tech-01/results/LAB-03A',
    [string]$C2
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../../..')
if ([IO.Path]::GetFullPath($Results) -eq [IO.Path]::GetFullPath($Inputs)) {
    throw 'Set Results to a separate evidence directory'
}
$container = docker ps --filter label=com.docker.compose.project=netmap-tech-01 --filter label=com.docker.compose.service=perf-frontend --format '{{.ID}}'
if (@($container).Count -ne 1 -or -not $container) { throw 'Expected one running lab frontend' }
$dir = Join-Path ([IO.Path]::GetTempPath()) ('netmap-tech-01-reference-' + [guid]::NewGuid())
New-Item -ItemType Directory $dir | Out-Null
New-Item -ItemType Directory -Force $Results | Out-Null
node frontend/node_modules/vite/bin/vite.js build lab/tech-01/reference --base ./ --outDir $dir |
    Set-Content -Encoding utf8 "$Results/build-reference.txt"
node lab/tech-01/reference/artifacts.mjs $Results (Join-Path $dir data) $Inputs @($C2 | Where-Object { $_ })
docker exec $container mkdir -p /usr/share/nginx/html/lab-reference
docker cp "$dir/." "${container}:/usr/share/nginx/html/lab-reference"
Write-Output "Built files: $dir"
