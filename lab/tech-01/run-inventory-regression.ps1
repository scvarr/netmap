param(
    [Parameter(Mandatory)][ValidateSet('SMALL','SCOPED','PORT_HEAVY','LARGE','CONTROL')][string]$Profile,
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]*$')][string]$ResultName = 'LAB-02B'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
Set-Location -LiteralPath (Join-Path $PSScriptRoot '../..')

function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f lab/tech-01/compose.lab-01.yaml @args
    if ($LASTEXITCODE) { throw "Compose command failed ($LASTEXITCODE)" }
}

$output = "lab/tech-01/results/$ResultName/regression"
$fixture = "/lab/results/$ResultName/bounded/fixture-$Profile.json"
New-Item -ItemType Directory -Force "$output/scoped", "$output/reads" | Out-Null
Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/scoped-oracle.py $fixture $Profile |
    Set-Content -Encoding utf8 "$output/scoped/oracle-$Profile.json"
if ($Profile -eq 'CONTROL') {
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/control.py measure $fixture |
        Set-Content -Encoding utf8 "$output/scoped/control-api.json"
} else {
    Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/scoped-rows.py $fixture |
        Set-Content -Encoding utf8 "$output/reads/rows-$Profile.json"
    if ($Profile -in @('SMALL','SCOPED')) {
        Lab exec -T -e PYTHONPATH=/app perf-backend python /lab/server.py $fixture --budget 6 --cases object-a projection-focus |
            Set-Content -Encoding utf8 "$output/server-$Profile.jsonl"
    }
}
