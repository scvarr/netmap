param([string]$Results = 'lab/tech-01/results/LAB-03B')
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../../..')
if (Test-Path -LiteralPath $Results) { throw 'Set Results to a fresh evidence directory' }
New-Item -ItemType Directory $Results | Out-Null
$compose = @('-p', 'netmap-tech-01', '-f', 'compose.perf.yaml',
    '-f', 'lab/tech-01/compose.lab-01.yaml', '-f', 'lab/tech-01/compose.inventory.yaml')
$lab = 'label=com.docker.compose.project=netmap-tech-01'
$userProject = 'label=com.docker.compose.project=netmap'
function DockerState {
    docker compose ls --all --format json | ConvertFrom-Json |
        Where-Object { $_.Name -in 'netmap-tech-01', 'netmap' } |
        Select-Object Name, Status | ConvertTo-Csv -NoTypeInformation
    docker ps -a --filter $lab --format '{{.Names}} {{.Status}} {{.Label "com.docker.compose.project"}}'
    docker ps -a --filter $userProject --format '{{.Names}} {{.Status}} {{.Label "com.docker.compose.project"}}'
    docker volume inspect netmap-tech-01_lab_pgdata --format '{{.Name}} {{json .Labels}}'
    docker network ls --filter $lab --format '{{.Name}} {{.Label "com.docker.compose.project"}}'
}
DockerState | Set-Content -Encoding utf8 "$Results/docker-preflight.txt"
$owner = docker volume inspect netmap-tech-01_lab_pgdata --format '{{index .Labels "com.docker.compose.project"}}'
if ($owner -ne 'netmap-tech-01') { throw 'Unexpected lab volume ownership' }
$b = "$PSScriptRoot/browser.mjs"
$matrix = @(
    @('SMALL', 'DEV'), @('MEDIUM', 'DEV'), @('PORT_HEAVY', 'DEV'),
    @('MEDIUM', 'STANDARD-EMU'), @('PORT_HEAVY', 'LIMITED-EMU')
)
try {
    docker compose @compose up -d --wait --no-build
    & "$PSScriptRoot/publish-local.ps1" -Results $Results
    Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors |
        ConvertTo-Json | Set-Content -Encoding utf8 "$Results/cpu.json"
    Get-CimInstance Win32_OperatingSystem | Select-Object Caption, Version, TotalVisibleMemorySize |
        ConvertTo-Json | Set-Content -Encoding utf8 "$Results/host.json"
    node --test "$PSScriptRoot/hit.test.mjs" "$PSScriptRoot/scene.test.mjs" |
        Set-Content -Encoding utf8 "$Results/node-test.txt"
    foreach ($renderer in 'R1', 'R2') {
        $env:LAB_VIEWPORT_WIDTH = '1920'
        $env:LAB_VIEWPORT_HEIGHT = '1080'
        node $b AB DEV control $Results $renderer
        $env:LAB_VIEWPORT_WIDTH = '1024'
        $env:LAB_VIEWPORT_HEIGHT = '768'
        node $b AB STANDARD-EMU control $Results $renderer
    }
    $env:LAB_VIEWPORT_WIDTH = '1920'
    $env:LAB_VIEWPORT_HEIGHT = '1080'
    foreach ($cell in $matrix) {
        foreach ($renderer in 'R1', 'R2') {
            Write-Output "Series $renderer $($cell -join ' ')"
            node $b $cell[0] $cell[1] series $Results $renderer
            node $b $cell[0] $cell[1] cold $Results $renderer
        }
    }
    foreach ($renderer in 'R1', 'R2') {
        node $b MEDIUM DEV controls $Results $renderer
        node $b MEDIUM DEV trace $Results $renderer
        node $b MEDIUM LIMITED-EMU trace $Results $renderer
    }
    $motion = @(@('SMALL', 'DEV'), @('MEDIUM', 'DEV'), @('MEDIUM', 'STANDARD-EMU'), @('MEDIUM', 'LIMITED-EMU'))
    foreach ($cell in $motion) {
        foreach ($renderer in 'R1', 'R2') {
            Write-Output "Motion $renderer $($cell -join ' ')"
            node $b $cell[0] $cell[1] motion $Results $renderer
        }
    }
} finally {
    Remove-Item Env:LAB_VIEWPORT_WIDTH, Env:LAB_VIEWPORT_HEIGHT -ErrorAction SilentlyContinue
    docker compose @compose stop -t 2 2>&1 | Set-Content -Encoding utf8 "$Results/docker-stop.txt"
    DockerState | Set-Content -Encoding utf8 "$Results/docker-final.txt"
}
