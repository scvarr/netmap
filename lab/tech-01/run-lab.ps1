param(
    [Parameter(Mandatory)]
    [ValidateSet('SMALL', 'SMALL_WARM', 'MEDIUM', 'PORT_HEAVY', 'PORT_PROBES', 'LARGE', 'SCOPED', 'CONTROL', 'G1')]
    [string]$Profile,
    [ValidateSet(42, 43)]
    [int]$Seed = 42,
    [string]$Output = 'lab/tech-01/results/LAB-01'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$outputDir = New-Item -ItemType Directory -Force $Output
if (-not $outputDir.FullName.StartsWith((Join-Path $PSScriptRoot 'results') + [IO.Path]::DirectorySeparatorChar)) {
    throw 'Output must be below lab/tech-01/results so the diagnostic container can read the fixture.'
}
$mountOutput = '/lab/' + [IO.Path]::GetRelativePath($PSScriptRoot, $outputDir.FullName).Replace('\', '/')

function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml @args
}

if ($Profile -eq 'G1') {
    Lab exec -T perf-db psql -U netmap -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname = 'netmap_test'" |
        ForEach-Object { if ($_ -eq '1') { $script:testDatabaseExists = $true } }
    if (-not $script:testDatabaseExists) { Lab exec -T perf-db createdb -U netmap netmap_test }
    Lab exec -T -e DATABASE_URL=postgresql+psycopg://netmap:netmap@perf-db:5432/netmap_test perf-backend alembic upgrade head
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $testEnv = @('-e', 'DATABASE_URL=postgresql+psycopg://netmap:netmap@perf-db:5432/netmap_test', '-e', 'NETMAP_TEST_DATABASE=1')
    Lab exec -T @testEnv perf-backend pytest -q tests/test_exact_l1_group.py tests/test_l1_trace_performance.py tests/test_optical_diagnostics_corrective.py tests/test_automatic_location_layout.py tests/test_cable_domain_constraints.py |
        Tee-Object -FilePath (Join-Path $outputDir 'g1.txt')
    $testExit = $LASTEXITCODE
    Lab exec -T @testEnv perf-backend python -m perf.l1_trace --seed --cases /tmp/lab01-l1-cases.json --output /tmp/lab01-l1-evidence.json |
        Tee-Object -FilePath (Join-Path $outputDir 'historical-l1-run.txt')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    Lab cp perf-backend:/tmp/lab01-l1-cases.json (Join-Path $outputDir 'historical-l1-cases.json')
    Lab cp perf-backend:/tmp/lab01-l1-evidence.json (Join-Path $outputDir 'historical-l1-evidence.json')
    exit $testExit
}

if ($Profile -eq 'CONTROL') {
    if ($Seed -ne 42) { throw 'CONTROL uses seed 42' }
    if (Test-Path -LiteralPath (Join-Path $outputDir 'control-browser.jsonl')) {
        throw 'Choose a fresh output directory for CONTROL'
    }
    Lab stop -t 2 perf-frontend perf-backend
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/control.py seed |
        Set-Content -Encoding utf8 (Join-Path $outputDir 'control-fixture.json')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    Lab up -d --wait
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/control.py measure "$mountOutput/control-fixture.json" |
        Set-Content -Encoding utf8 (Join-Path $outputDir 'control-api.json')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    node frontend/perf/lab-01-control.mjs $outputDir.FullName
    exit $LASTEXITCODE
}

$copies = if ($Profile -eq 'SCOPED') { 10 } else { 1 }
$dataset = switch ($Profile) {
    'SCOPED' { 'SMALL' }
    'SMALL_WARM' { 'SMALL' }
    'PORT_PROBES' { 'PORT_HEAVY' }
    default { $Profile }
}
$key = "$Profile-$Seed"
$fixture = Join-Path $outputDir "$key.json"
# Chromium can disconnect while a synchronous handler still holds PostgreSQL locks.
Lab stop -t 2 perf-frontend perf-backend
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/fixture.py $dataset --seed $Seed --copies $copies |
    Set-Content -Encoding utf8 $fixture
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Lab exec -T perf-db psql -U netmap -d netmap_perf -c ANALYZE
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Lab up -d --wait perf-backend perf-frontend
if ($LASTEXITCODE) { exit $LASTEXITCODE }

function Server {
    param([string]$Suffix)
    $target = Join-Path $outputDir "server-$key$Suffix.jsonl"
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/server.py "$mountOutput/$key.json" @args |
        Set-Content -Encoding utf8 $target
    if ($LASTEXITCODE) { throw "Server harness failed for $key $Suffix" }
    if (Select-String -Quiet -SimpleMatch '"error": "timed out"' -LiteralPath $target) {
        # A disconnected client does not cancel a synchronous FastAPI handler.
        Lab restart perf-backend
        Lab up -d --wait --no-deps perf-backend
        if ($LASTEXITCODE) { throw 'LAB-01 backend recovery failed' }
    }
}

function Browser {
    param([string]$Scenario, [string]$Mode, [string]$Scope, [string]$Suffix = '')
    $destination = Join-Path $outputDir "browser-$key-$Scenario-$Mode-$Scope$Suffix.jsonl"
    if (Test-Path -LiteralPath $destination) { throw "Choose a fresh output directory for $destination" }
    node frontend/perf/lab-01.mjs $fixture $destination $Scenario $Mode $Scope
    if ($LASTEXITCODE) { Write-Warning "Browser scenario failed. Inspect $destination." }
}

switch ($Profile) {
    'SMALL' {
        Server '' --diagnostic --cases map-focus map-overview projection-focus cable object-a inventory exact group
        if ($Seed -eq 42) {
            Server '-plain' --plain --cases object-a cable
            Browser cold DEV OVERVIEW
            Browser reload DEV OVERVIEW
            Browser input DEV FOCUS
            Browser ui DEV OVERVIEW
            Browser controls DEV FOCUS
            Browser cpu DEV OVERVIEW
            if (-not (Test-Path -LiteralPath (Join-Path $outputDir 'browser-MEDIUM-42-motion-DEV-AREA.jsonl')) -or
                -not (Select-String -Quiet -Pattern '"action":"pan-zoom-30s".*"ok":true' -LiteralPath (Join-Path $outputDir 'browser-MEDIUM-42-motion-DEV-AREA.jsonl'))) {
                Browser motion DEV OVERVIEW
            }
        } else {
            try {
                foreach ($delay in 0, 20, 100) {
                    $env:LAB_LATENCY_MS = "$delay"
                    Browser cold DEV FOCUS "-CDP-$delay"
                }
                $env:LAB_LATENCY_MS = '0'
                foreach ($size in @(@(1024, 768), @(1440, 1000))) {
                    $env:LAB_VIEWPORT_WIDTH = "$($size[0])"
                    $env:LAB_VIEWPORT_HEIGHT = "$($size[1])"
                    Browser probe DEV FOCUS "-$($size[0])x$($size[1])"
                }
            } finally {
                Remove-Item Env:LAB_LATENCY_MS,Env:LAB_VIEWPORT_WIDTH,Env:LAB_VIEWPORT_HEIGHT -ErrorAction SilentlyContinue
            }
        }
    }
    'SCOPED' { Server '' --diagnostic --budget 4 --cases object-a cable projection-focus exact }
    'SMALL_WARM' {
        Browser reload DEV OVERVIEW
        Browser ui-form DEV OVERVIEW
        Browser hide DEV FOCUS
    }
    'MEDIUM' {
        Server '' --diagnostic --budget 6 --cases map-area projection-focus cable object-a group inventory
        Browser reload DEV AREA
        Browser motion DEV AREA
        Browser reload STANDARD-EMU AREA
    }
    'PORT_HEAVY' {
        Server '' --diagnostic --budget 6 --case-budget 0 --cases map-focus exact group cable projection-focus inventory
        Browser input DEV FOCUS
        Browser input LIMITED-EMU FOCUS
    }
    'PORT_PROBES' {
        Server '' --diagnostic --budget 6 --cases bulk-preview group
        Browser input LIMITED-EMU FOCUS
        Lab restart perf-backend
        Lab up -d --wait --no-deps perf-backend
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
        Server '-write' --budget 6 --cases bulk-write
    }
    'LARGE' {
        Server '' --diagnostic --budget 6 --cases map-overview map-focus cable exact group object-a projection-focus
        Server '-concurrent' --clients 4 --cases cable exact
        Browser reload DEV OVERVIEW
        Server '-inventory' --budget 6 --cases inventory
    }
}
exit 0
