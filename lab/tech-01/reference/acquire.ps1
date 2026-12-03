param([string]$Output = 'lab/tech-01/results/LAB-03A')
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../../..')
function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml -f lab/tech-01/compose.inventory.yaml @args
}
if ((docker volume inspect netmap-tech-01_lab_pgdata --format '{{index .Labels "com.docker.compose.project"}}') -cne 'netmap-tech-01') {
    throw 'Unexpected laboratory volume owner'
}
$dir = New-Item -ItemType Directory -Force $Output
$relative = [IO.Path]::GetRelativePath((Resolve-Path lab/tech-01), $dir.FullName).Replace('\', '/')
if (-not $relative.StartsWith('results/')) { throw 'Output must be under laboratory results' }
if (Test-Path (Join-Path $dir.FullName 'SMALL-42.json')) { throw 'Choose a fresh acquisition output' }
$legacy = 'lab/tech-01/results/LAB-02C/scenes'
$probe = 'frontend/perf/.lab-03a-current.mjs'
if (Test-Path $probe) { throw 'Temporary browser probe already exists' }
$source = Get-Content -Raw frontend/perf/lab-01.mjs
# Keep the existing action implementation and shorten only the series.
$source.Replace("repeat(page, 'warm-reload', 50", "repeat(page, 'warm-reload', 5").Replace(
    'for (let i = 0; i < 3; i++) {', 'for (let i = 0; i < 1; i++) {').Replace(
    'operationTrials: 50', 'operationTrials: 5').Replace('motionRuns: 3', 'motionRuns: 1') |
    Set-Content -Encoding utf8 $probe
try {
    foreach ($profile in @('SMALL', 'MEDIUM', 'PORT_HEAVY', 'CONTROL')) {
        Lab stop -t 2 perf-frontend perf-backend
        $fixture = Join-Path $dir.FullName "$profile-42.json"
        if ($profile -eq 'CONTROL') {
            Lab run -T --rm --no-deps perf-backend python /lab/control.py seed | Set-Content -Encoding utf8 $fixture
            $reference = "$legacy/control-fixture.json"
        } else {
            Lab run -T --rm --no-deps perf-backend python /lab/fixture.py $profile --seed 42 | Set-Content -Encoding utf8 $fixture
            $reference = "$legacy/$profile-42.json"
        }
        if ((Get-Content -Raw $fixture | ConvertFrom-Json).fixture_rows_sha256 -cne
            (Get-Content -Raw $reference | ConvertFrom-Json).fixture_rows_sha256) { throw "Fixture drift for $profile" }
        Lab exec -T perf-db psql -U netmap -d netmap_perf -c ANALYZE | Out-Null
        Lab up -d --wait perf-backend perf-frontend
        if ($profile -eq 'CONTROL') {
            Copy-Item $fixture "$Output/control-fixture.json"
            Lab exec -T perf-backend python /lab/control.py measure "/lab/$relative/CONTROL-42.json" |
                Set-Content -Encoding utf8 "$Output/control-api.json"
            $env:LAB_CLIENT_CONTROL = '1'
            try { node frontend/perf/lab-01-control.mjs $dir.FullName }
            finally { Remove-Item Env:LAB_CLIENT_CONTROL }
        } else {
            $scope = @{SMALL='OVERVIEW'; MEDIUM='AREA'; PORT_HEAVY='FOCUS'}[$profile]
            Lab exec -T perf-backend python /lab/reference/capture.py "/lab/$relative/$profile-42.json" $scope |
                Set-Content -Encoding utf8 "$Output/$profile-payload.json"
            if ($profile -eq 'SMALL') { node $probe $fixture "$Output/R0-SMALL-warm.jsonl" reload DEV $scope }
            if ($profile -ne 'PORT_HEAVY') { node $probe $fixture "$Output/R0-$profile-motion.jsonl" motion DEV $scope }
        }
    }
} finally {
    Remove-Item -LiteralPath $probe
}
