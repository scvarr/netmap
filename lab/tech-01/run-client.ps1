param(
    [Parameter(Mandatory)]
    [string]$Output,
    [ValidateSet('SMALL', 'CONTROL', 'MEDIUM', 'PORT_HEAVY', 'LARGE')]
    [string[]]$Profiles = @('SMALL', 'CONTROL', 'MEDIUM', 'PORT_HEAVY', 'LARGE')
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')
$outputDir = New-Item -ItemType Directory -Force $Output
if (-not $outputDir.FullName.StartsWith((Join-Path $PSScriptRoot 'results') + [IO.Path]::DirectorySeparatorChar)) {
    throw 'Output must be below lab/tech-01/results.'
}
if (Get-ChildItem -LiteralPath $outputDir.FullName | Select-Object -First 1) {
    throw 'Choose a fresh output directory.'
}
$mountOutput = '/lab/' + [IO.Path]::GetRelativePath($PSScriptRoot, $outputDir.FullName).Replace('\', '/')

function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml -f lab/tech-01/compose.inventory.yaml @args
    if ($LASTEXITCODE) { throw 'Compose command failed.' }
}

function Browser($Scenario, $Mode, $Scope) {
    $target = Join-Path $outputDir "$($Profile.ToLower())-$Scenario-$Mode-$Scope.jsonl"
    node frontend/perf/lab-01.mjs $fixture $target $Scenario $Mode $Scope
    if ($LASTEXITCODE) { Write-Warning "Browser cutoff or error. See $target." }
}

$env:LAB_SCREENSHOTS = Join-Path $outputDir 'screens'
foreach ($Profile in $Profiles) {
    Lab stop -t 2 perf-frontend perf-backend
    $fixture = Join-Path $outputDir "$Profile-42.json"
    if ($Profile -eq 'CONTROL') {
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/control.py seed |
            Set-Content -Encoding utf8 (Join-Path $outputDir 'control-fixture.json')
    } else {
        Lab run -T --rm --no-deps -e PYTHONPATH=/app perf-backend python /lab/fixture.py $Profile --seed 42 |
            Set-Content -Encoding utf8 $fixture
    }
    Lab exec -T perf-db psql -U netmap -d netmap_perf -c ANALYZE
    Lab up -d --wait perf-backend perf-frontend
    switch ($Profile) {
        'SMALL' {
            Browser client-paths DEV FOCUS
            Browser presence DEV FOCUS
        }
        'CONTROL' {
            Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/control.py measure "$mountOutput/control-fixture.json" |
                Set-Content -Encoding utf8 (Join-Path $outputDir 'control-api.json')
            $env:LAB_CLIENT_CONTROL = '1'
            try {
                node frontend/perf/lab-01-control.mjs $outputDir.FullName
                if ($LASTEXITCODE) { Write-Warning 'CONTROL browser error. See control-browser.jsonl.' }
            } finally {
                Remove-Item Env:LAB_CLIENT_CONTROL
            }
        }
        'MEDIUM' {
            Browser reload DEV AREA
            Browser cpu DEV AREA
            Browser reload STANDARD-EMU AREA
        }
        'PORT_HEAVY' {
            Browser input DEV FOCUS
            Browser input LIMITED-EMU FOCUS
            Browser client-paths DEV FOCUS
        }
        'LARGE' {
            Browser client-paths DEV FOCUS
            Browser reload DEV OVERVIEW
        }
    }
}
