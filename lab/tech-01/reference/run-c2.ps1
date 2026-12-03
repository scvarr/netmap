param(
    [Parameter(Mandatory)][string]$Results,
    [ValidateSet('correctness', 'scale', 'motion', 'lifecycle', 'fallback')]
    [string[]]$Stages = @('correctness', 'scale', 'motion', 'lifecycle'),
    [ValidateSet('R1', 'R2', 'R3', 'R4')][string[]]$Renderers = @('R1','R2','R3','R4'),
    [switch]$SkipExisting,
    [ValidateSet('R1', 'R2')][string]$Fallback
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
if ('fallback' -in $Stages -and !$Fallback) { throw 'Set -Fallback to the renderer checked in LIMITED-EMU' }
$browser = Join-Path $PSScriptRoot 'browser.mjs'
$oldC2 = $env:LAB_C2
$oldFallback = $env:LAB_FALLBACK
$env:LAB_C2 = '1'
function Run($Renderer, $Name, $Profile, $Kind) {
    $file = Join-Path $Results "$Renderer-$Name-$Profile-$Kind.jsonl"
    if (Test-Path -LiteralPath $file) {
        if ($SkipExisting) { return }
        throw "Results already exist at $file"
    }
    node $browser $Name $Profile $Kind $Results $Renderer
    "$Renderer $Name $Profile $Kind exit=$LASTEXITCODE" | Tee-Object -FilePath "$Results/campaign.txt" -Append
}
function Complete($Renderer, $Name, $Profile, $Kind, $Action, $Count) {
    $file = Join-Path $Results "$Renderer-$Name-$Profile-$Kind.jsonl"
    if (!(Test-Path -LiteralPath $file)) { return $false }
    $records = @(Get-Content $file | ConvertFrom-Json | Where-Object { $_.action -eq $Action -and $_.phase -eq 'measured' })
    return ($records.Count -eq $Count -and @($records | Where-Object { $_.ok -ne $true }).Count -eq 0)
}
try {
    if ('correctness' -in $Stages) {
        foreach ($r in $Renderers) {
            Run $r MEDIUM STANDARD-EMU series
            Run $r MEDIUM STANDARD-EMU seed-control
        }
        foreach ($r in $Renderers | Where-Object { $_ -in 'R1','R2' }) {
            Run $r MEDIUM_BASE LIMITED-EMU series
            Run $r AB LIMITED-EMU control
        }
    }
    if ('scale' -in $Stages) {
        $hasOverview = (Get-Content -Raw "$Results/passports.json" | ConvertFrom-Json).LARGE_OVERVIEW
        foreach ($profile in 'STANDARD-EMU','LIMITED-EMU') {
            foreach ($r in $Renderers | Where-Object { $profile -ne 'LIMITED-EMU' -or $_ -in 'R1','R2' }) {
                Run $r LARGE_FOCUS $profile series
                if ($hasOverview) { Run $r LARGE_OVERVIEW $profile series }
            }
        }
    }
    if ('motion' -in $Stages) {
        foreach ($r in $Renderers) {
            if (Complete $r MEDIUM STANDARD-EMU series exact-input 100) {
                Run $r MEDIUM STANDARD-EMU motion
            }
            Run $r MEDIUM_BASE STANDARD-EMU lod-motion
        }
        foreach ($profile in 'STANDARD-EMU','LIMITED-EMU') {
            foreach ($r in $Renderers) {
                if (Complete $r LARGE_OVERVIEW $profile series exact-input 100) {
                    Run $r LARGE_OVERVIEW $profile motion
                }
            }
        }
    }
    if ('lifecycle' -in $Stages) {
        foreach ($r in $Renderers) {
            if (Complete $r MEDIUM STANDARD-EMU series exact-input 100) {
                Run $r MEDIUM STANDARD-EMU lifecycle
            }
            foreach ($name in 'LARGE_FOCUS','LARGE_OVERVIEW') {
                if (Complete $r $name STANDARD-EMU series exact-input 100) {
                    Run $r $name STANDARD-EMU lifecycle
                }
            }
        }
    }
    if ('fallback' -in $Stages) {
        $env:LAB_FALLBACK = $Fallback
        foreach ($r in $Renderers | Where-Object { $_ -in 'R3','R4' }) {
            foreach ($profile in 'STANDARD-EMU','LIMITED-EMU') {
                Run $r MEDIUM $profile fallback
            }
        }
    }
} finally {
    $env:LAB_C2 = $oldC2
    $env:LAB_FALLBACK = $oldFallback
}
