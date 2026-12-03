param(
    [Parameter(Mandatory)][string]$Results,
    [ValidateSet('backend', 'control', 'matrix', 'diagnostics')][string]$Stage = 'matrix'
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$b = Join-Path $PSScriptRoot 'browser.mjs'
$width = $env:LAB_VIEWPORT_WIDTH
$height = $env:LAB_VIEWPORT_HEIGHT
function Invoke-Series($Name, $Profile, $Kind, $Renderer, $Width = 1920, $Height = 1080) {
    $env:LAB_VIEWPORT_WIDTH = "$Width"
    $env:LAB_VIEWPORT_HEIGHT = "$Height"
    Write-Output "$Renderer $Name $Profile $Kind ${Width}x${Height}"
    node $b $Name $Profile $Kind $Results $Renderer
}
try {
    if ($Stage -eq 'backend') {
        foreach ($profile in 'DEV', 'STANDARD-EMU', 'LIMITED-EMU') {
            foreach ($renderer in 'R3', 'R4') { Invoke-Series MEDIUM $profile backend $renderer }
        }
        return
    }
    foreach ($renderer in 'R3', 'R4') {
        $dev = (Get-Content -LiteralPath "$Results/$renderer-MEDIUM-DEV-backend.jsonl" |
            ConvertFrom-Json | Where-Object action -eq backend).available
        $standard = (Get-Content -LiteralPath "$Results/$renderer-MEDIUM-STANDARD-EMU-backend.jsonl" |
            ConvertFrom-Json | Where-Object action -eq backend).available
        if ($Stage -eq 'diagnostics') {
            if (!$dev) { continue }
            $sampler = $null
            try {
                if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
                    $sampler = Start-Process -FilePath 'nvidia-smi' -ArgumentList @(
                        '--query-gpu=timestamp,name,driver_model.current,utilization.gpu,memory.used', '--format=csv', '-lms', '200'
                    ) -PassThru -WindowStyle Hidden -RedirectStandardOutput "$Results/$renderer-device-trace.csv" `
                        -RedirectStandardError "$Results/$renderer-device-trace-stderr.txt"
                }
                Invoke-Series MEDIUM DEV trace $renderer
            } finally {
                if ($sampler -and !$sampler.HasExited) { Stop-Process -InputObject $sampler }
            }
            continue
        }
        if ($Stage -eq 'control') {
            if ($dev) { Invoke-Series AB DEV control $renderer }
            if ($standard) { Invoke-Series AB STANDARD-EMU control $renderer 1024 768 }
            continue
        }
        if ($dev) {
            foreach ($name in 'SMALL', 'MEDIUM', 'PORT_HEAVY') {
                Invoke-Series $name DEV series $renderer
                Invoke-Series $name DEV cold $renderer
            }
        }
        if ($standard) {
            Invoke-Series MEDIUM STANDARD-EMU series $renderer
            Invoke-Series MEDIUM STANDARD-EMU cold $renderer
        }
        if ($dev) {
            Invoke-Series MEDIUM DEV controls $renderer
            Invoke-Series SMALL DEV motion $renderer
            Invoke-Series MEDIUM DEV motion $renderer
        }
        if ($standard) { Invoke-Series MEDIUM STANDARD-EMU motion $renderer }
    }
} finally {
    $env:LAB_VIEWPORT_WIDTH = $width
    $env:LAB_VIEWPORT_HEIGHT = $height
}
