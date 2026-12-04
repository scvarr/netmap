param([Parameter(Mandatory)][string]$Out)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$env:NO_COLOR = '1'
$lab = 'lab/tech-01'
$checks = "$lab/integrated"
$stage = Join-Path ([IO.Path]::GetTempPath()) ('netmap-tech-01-integrated-' + [guid]::NewGuid())
$volume = 'netmap-tech-01_lab_pgdata'

function Lab {
    docker compose -p netmap-tech-01 -f compose.perf.yaml -f "$lab/compose.lab-01.yaml" -f "$lab/compose.inventory.yaml" @args
}
function DockerState {
    docker compose ls --all
    docker ps -a --filter label=com.docker.compose.project=netmap-tech-01 --format '{{.Names}} {{.Status}} {{json .Labels}}'
    docker ps --filter label=com.docker.compose.project=netmap --format '{{.Names}} {{.Status}}'
    docker volume inspect $volume --format '{{json .Labels}}'
}

New-Item -ItemType Directory $Out, $stage | Out-Null
DockerState > "$Out/docker-preflight.txt"
if ((docker volume inspect $volume --format '{{index .Labels "com.docker.compose.project"}}') -cne 'netmap-tech-01') {
    throw 'Unexpected laboratory volume owner'
}
Copy-Item "$lab/results/LAB-04/LARGE_AREA-payload.json" $stage
node "$lab/compute/artifacts.mjs" "$stage/data" $stage
Copy-Item "$stage/passports.json" $Out
node --test "$lab/reference/hit.test.mjs" "$lab/reference/scene.test.mjs" > "$Out/reference-tests.txt"
node frontend/node_modules/vite/bin/vite.js build $checks --base ./ --outDir "$stage/site" --emptyOutDir > "$Out/build.txt"

try {
    Lab up -d --wait --no-build
    & {
        docker inspect $(Lab ps -q) --format '{{.Name}} {{.Image}} {{.HostConfig.NanoCpus}} {{.HostConfig.Memory}}'
        Lab exec -T perf-db postgres --version
        Lab exec -T perf-backend python -c "import sys,fastapi,sqlalchemy; print(sys.version, fastapi.__version__, sqlalchemy.__version__)"
    } > "$Out/docker-runtime.txt"
    $front = @(docker ps --filter label=com.docker.compose.project=netmap-tech-01 --filter label=com.docker.compose.service=perf-frontend --format '{{.ID}}')
    if ($front.Count -ne 1) { throw 'Expected one laboratory frontend' }
    docker exec $front[0] mkdir -p /usr/share/nginx/html/lab-integrated/data
    docker cp "$stage/site/." "$($front[0]):/usr/share/nginx/html/lab-integrated"
    foreach ($name in 'MEDIUM42','MEDIUM43','FOCUS','AREA','OVERVIEW','group-5','AB','ABC','ABCD') {
        docker cp "$stage/data/$name.json" "$($front[0]):/usr/share/nginx/html/lab-integrated/data/"
    }
    foreach ($scope in 'AREA','FOCUS') {
        Lab exec -T perf-backend python /lab/reference/c2-input.py /lab/results/LAB-03C2 LARGE 42 $scope > "$stage/live-$scope.json"
    }
    node "$checks/verify-captures.mjs" $stage > "$Out/live-captures.jsonl"
    foreach ($clients in 1,4) {
        Lab exec -T perf-backend python /lab/server.py /lab/results/LAB-03C2/LARGE-42.json --clients $clients --cases projection-focus > "$Out/server-$clients.jsonl"
    }
    $browserRunsOk = $true
    foreach ($profile in 'STANDARD','LIMITED') {
        try { node "$checks/browser.mjs" $Out $profile }
        catch { $browserRunsOk = $false; Write-Warning $_ }
    }
    node "$checks/summarize.mjs" $Out > "$Out/summary.json"
    if (!$browserRunsOk) { throw 'See browser JSONL for failed checks' }
} finally {
    Lab stop -t 2
    DockerState > "$Out/docker-final.txt"
}
