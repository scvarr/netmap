param(
    [Parameter(Mandatory)]
    [ValidateSet('current', 'scoped', 'reads')]
    [string]$Phase,
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]*$')]
    [string]$ResultName = 'LAB-02A'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$output = "lab/tech-01/results/$ResultName/$Phase"
$referenceRoot = 'lab/tech-01/results/LAB-01'
New-Item -ItemType Directory -Force $output | Out-Null

function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml @args
}

$profiles = @('SMALL', 'SCOPED', 'PORT_HEAVY', 'CONTROL')
if ($Phase -eq 'scoped') { $profiles += 'LARGE' }
if ($Phase -eq 'reads') { $profiles = @('SMALL', 'SCOPED', 'PORT_HEAVY') }
foreach ($profile in $profiles) {
    Write-Output "Running $Phase $profile"
    Lab stop -t 2 perf-frontend perf-backend
    if ($profile -eq 'CONTROL') {
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/control.py seed |
            Set-Content -Encoding utf8 "$output/fixture-$profile.json"
        $reference = "$referenceRoot/corrective/control-fixture.json"
    } else {
        $dataset = if ($profile -eq 'SCOPED') { 'SMALL' } else { $profile }
        $copies = if ($profile -eq 'SCOPED') { 10 } else { 1 }
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/fixture.py $dataset --seed 42 --copies $copies |
            Set-Content -Encoding utf8 "$output/fixture-$profile.json"
        $reference = "$referenceRoot/$profile-42.json"
    }
    $generated = Get-Content -Raw "$output/fixture-$profile.json" | ConvertFrom-Json
    $expected = Get-Content -Raw $reference | ConvertFrom-Json
    if ($generated.fixture_rows_sha256 -cne $expected.fixture_rows_sha256) {
        throw "Fixture checksum differs for $profile"
    }
    Lab exec -T perf-db psql -U netmap -d netmap_perf -c ANALYZE | Out-Null
    Lab up -d --wait perf-backend
    $fixture = "/lab/results/$ResultName/$Phase/fixture-$profile.json"
    if ($Phase -eq 'reads') {
        Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/scoped-rows.py $fixture |
            Set-Content -Encoding utf8 "$output/rows-$profile.json"
        continue
    }
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/scoped-oracle.py $fixture $profile |
        Set-Content -Encoding utf8 "$output/oracle-$profile.json"
    if ($profile -eq 'CONTROL') {
        Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/control.py measure $fixture |
            Set-Content -Encoding utf8 "$output/control-api.json"
    } elseif ($Phase -eq 'scoped') {
        $budget = @{SMALL = 12; SCOPED = 4; PORT_HEAVY = 6; LARGE = 6}[$profile]
        $caseBudget = if ($profile -eq 'PORT_HEAVY') { 0 } else { 90 }
        Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/server.py $fixture --diagnostic --budget $budget --case-budget $caseBudget --cases object-a projection-focus |
            Set-Content -Encoding utf8 "$output/server-$profile.jsonl"
    }
}
