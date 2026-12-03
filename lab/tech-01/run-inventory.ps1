param(
    [Parameter(Mandatory)][ValidateSet('current','full','bounded')][string]$Phase,
    [Parameter(Mandatory)][ValidateSet('SMALL','MEDIUM','PORT_HEAVY','LARGE','CONTROL','SCOPED')][string[]]$Profiles,
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]*$')][string]$ResultName = 'LAB-02B'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$output = "lab/tech-01/results/$ResultName/$Phase"
$referenceRoot = 'lab/tech-01/results/LAB-01'
New-Item -ItemType Directory -Force $output | Out-Null

function Lab {
    $files = @('-f', 'compose.perf.yaml', '-f', 'lab/tech-01/compose.lab-01.yaml')
    if ($Phase -eq 'bounded') { $files += @('-f', 'lab/tech-01/compose.inventory.yaml') }
    docker compose -p netmap-tech-01 @files @args
    if ($LASTEXITCODE) { throw "Compose command failed ($LASTEXITCODE)" }
}

foreach ($profile in $Profiles) {
    Write-Output "$Phase $profile"
    Lab stop -t 2 perf-frontend perf-backend
    $manifest = "$output/fixture-$profile.json"
    if ($profile -eq 'CONTROL') {
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/control.py seed |
            Set-Content -Encoding utf8 $manifest
        $reference = "$referenceRoot/corrective/control-fixture.json"
    } else {
        $dataset = if ($profile -eq 'SCOPED') { 'SMALL' } else { $profile }
        $copies = if ($profile -eq 'SCOPED') { 10 } else { 1 }
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/fixture.py $dataset --seed 42 --copies $copies |
            Set-Content -Encoding utf8 $manifest
        $reference = "$referenceRoot/$profile-42.json"
    }
    $generated = Get-Content -Raw $manifest | ConvertFrom-Json
    $expected = Get-Content -Raw $reference | ConvertFrom-Json
    if ($generated.fixture_rows_sha256 -cne $expected.fixture_rows_sha256) {
        throw "Fixture checksum differs for $profile"
    }
    Lab exec -T perf-db psql -U netmap -d netmap_perf -c ANALYZE | Out-Null
    Lab up -d --wait perf-backend
    $fixture = "/lab/results/$ResultName/$Phase/fixture-$profile.json"
    if ($Phase -eq 'bounded') {
        if ($profile -ne 'CONTROL') {
            Lab exec -T perf-backend python /lab/inventory-pages-bench.py $fixture http |
                Set-Content -Encoding utf8 "$output/http-$profile.jsonl"
            Lab exec -T perf-backend python /lab/inventory-pages-bench.py $fixture diagnostic |
                Set-Content -Encoding utf8 "$output/diagnostic-$profile.jsonl"
        }
        $oracle = @()
        if (Test-Path "lab/tech-01/results/$ResultName/full/http-$profile.json") {
            $oracle = @('--full-oracle', "/lab/results/$ResultName/full/http-$profile.json")
        }
        Lab exec -T perf-backend python /lab/inventory-pages-bench.py $fixture verify @oracle |
            Set-Content -Encoding utf8 "$output/semantic-$profile.json"
        if ($profile -ne 'MEDIUM') {
            & "$PSScriptRoot/run-inventory-regression.ps1" $profile -ResultName $ResultName
        }
        continue
    }
    $warmups = 0
    $trials = 1
    if ($Phase -eq 'full') {
        if ($profile -in @('SMALL','MEDIUM')) { $warmups = 5; $trials = 50 }
        if ($profile -eq 'LARGE') { $warmups = 1; $trials = 3 }
    }
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/inventory_bench.py $fixture --warmups $warmups --trials $trials |
        Set-Content -Encoding utf8 "$output/http-$profile.json"
    if (($Phase -eq 'full' -and $profile -ne 'CONTROL') -or ($Phase -eq 'current' -and $profile -eq 'PORT_HEAVY')) {
        Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/inventory_bench.py $fixture --diagnostic |
            Set-Content -Encoding utf8 "$output/diagnostic-$profile.json"
    }
}
