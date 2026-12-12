param([string]$Payload,[ValidateSet('all','purchases','shell','performance','health','health-chart','health-hover','health-sync','readability','home-sort','rail-order','queue','queue-style','motion-lifecycle')][string]$Scope='all',[ValidateSet('native_smoke','summary_ui_smoke','integrated_ui_smoke','illness_smoke','native_setup_smoke')][string]$Suite='native_smoke')
$ErrorActionPreference='Stop'
$repo=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$fixture=Join-Path $repo 'build\native-test'
$electron=Join-Path $repo 'node_modules\electron\dist\electron.exe'
$python=if($Payload){Join-Path ([IO.Path]::GetFullPath($Payload)) 'resources\runtime\python.exe'}else{Join-Path $repo 'build\runtime\python.exe'}
foreach($file in @($electron,$python)){if(-not (Test-Path -LiteralPath $file -PathType Leaf)){throw "Missing test runtime: $file"}}
$mutex=[Threading.Mutex]::new($false,'Local\WorkdeskSyntheticGuiTests')
try{$owned=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owned=$true}
if(!$owned){$mutex.Dispose();throw 'Another isolated test owns the fixture; not resetting it.'}
$names=@('WORKDESK_HOME','WORKDESK_PYTHON','WORKDESK_TEST_PAYLOAD','WORKDESK_SMOKE_SCOPE','PYTHONDONTWRITEBYTECODE','PYTHONUTF8','PYTHONIOENCODING')
$previous=@{};foreach($name in $names){$previous[$name]=[Environment]::GetEnvironmentVariable($name,'Process')}
try{
 if($Suite -eq 'native_setup_smoke'){
  $fixture=Join-Path $repo ('build\setup-test-'+[guid]::NewGuid().ToString('N'));New-Item -ItemType Directory -Path $fixture|Out-Null
 }
 $env:WORKDESK_HOME=$fixture;$env:WORKDESK_PYTHON=$python
 $env:WORKDESK_TEST_PAYLOAD=if($Payload){[IO.Path]::GetFullPath($Payload)}else{$null}
 $env:WORKDESK_SMOKE_SCOPE=$Scope
 $env:PYTHONDONTWRITEBYTECODE='1';$env:PYTHONUTF8='1';$env:PYTHONIOENCODING='utf-8'
 if($Suite -ne 'native_setup_smoke'){
  & $python (Join-Path $repo 'scripts\make_fixture.py')
  if($LASTEXITCODE){throw 'Synthetic fixture preparation failed'}
 }
 $started=Get-Date
 & $python (Join-Path $repo 'scripts\quiet_desktop.py') $Suite
 if($LASTEXITCODE){throw "Isolated test unavailable or failed ($LASTEXITCODE); not retrying on your desktop."}
 $resultFile=Join-Path $fixture @{'native_smoke'='native-smoke.json';'native_setup_smoke'='native-setup.json';'summary_ui_smoke'='summary-ui-smoke.json';'integrated_ui_smoke'='integrated-result.json';'illness_smoke'='illness-smoke.json'}[$Suite]
 if(-not (Test-Path -LiteralPath $resultFile) -or (Get-Item -LiteralPath $resultFile).LastWriteTime -lt $started){throw 'Missing fresh native result; an old result is not a pass'}
 $result=Get-Content -LiteralPath $resultFile -Raw | ConvertFrom-Json
 if(-not $result.ok){throw 'Native checks reported failure'}
 'Native smoke: '+$result.checks.Count+' checks passed; durable logs saved in the isolated fixture.'
}finally{foreach($name in $names){[Environment]::SetEnvironmentVariable($name,$previous[$name],'Process')};$mutex.ReleaseMutex();$mutex.Dispose()}
