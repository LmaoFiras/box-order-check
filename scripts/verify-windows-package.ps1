param([Parameter(Mandatory = $true)][string]$PackageFile)

$ErrorActionPreference = 'Stop'
$package = (Resolve-Path -LiteralPath $PackageFile).Path
$tempRoot = [System.IO.Path]::GetTempPath().TrimEnd('\')
$testRoot = [System.IO.Path]::GetFullPath((Join-Path $tempRoot ('pure-pack-verify-' + [Guid]::NewGuid().ToString('N'))))
if (![System.IO.Path]::GetDirectoryName($testRoot).Equals($tempRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Unexpected verification directory.'
}
[System.IO.Directory]::CreateDirectory($testRoot) | Out-Null
$child = $null
try {
    $assembly = [System.Reflection.Assembly]::LoadFrom($package)
    $idReader = New-Object System.IO.StreamReader($assembly.GetManifestResourceStream('PurePackBuildId'))
    try { $buildId = $idReader.ReadToEnd().Trim() } finally { $idReader.Dispose() }
    $payloadStream = $assembly.GetManifestResourceStream('PurePackPayload')
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = [BitConverter]::ToString($sha.ComputeHash($payloadStream)).Replace('-','').ToLowerInvariant()
    } finally { $sha.Dispose(); $payloadStream.Dispose() }
    if ($hash.Substring(0,24) -ne $buildId) { throw 'Payload identifier mismatch.' }
    $windowType = $assembly.GetType('WorkspaceWindow', $true)
    $install = $windowType.GetMethod('InstallPayload', [System.Reflection.BindingFlags]'NonPublic,Static')
    $installRoot = [string](Join-Path $testRoot 'app')
    $app = $install.Invoke($null, [object[]]@($installRoot))
    foreach ($file in @('node.exe','server/index.mjs','src/generateJob.mjs','dist/index.html',
        'dist/tessdata/eng.traineddata.gz','dist/tesseract/worker.min.js','dist/tesseract/core/tesseract-core-lstm.wasm.js')) {
        if (!(Test-Path -LiteralPath (Join-Path $app $file) -PathType Leaf)) { throw "Missing $file" }
    }
    if (Get-ChildItem -LiteralPath $app -Recurse -File -Force | Where-Object { $_.Name -in @('.env','team.json','ai-settings.json') }) {
        throw 'Package contains private workspace files.'
    }
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $port = $listener.LocalEndpoint.Port
    $listener.Stop()
    $info = New-Object System.Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $app 'node.exe'
    $info.Arguments = 'server/index.mjs'
    $info.WorkingDirectory = $app
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.EnvironmentVariables['HOST'] = '127.0.0.1'
    $info.EnvironmentVariables['PORT'] = [string]$port
    $info.EnvironmentVariables['BOXLINE_DATA_DIR'] = Join-Path $testRoot 'data'
    $info.EnvironmentVariables['BOXLINE_SETUP_TOKEN'] = 'isolated-verification-token'
    $info.EnvironmentVariables['BOXLINE_COOKIE_SECURE'] = '0'
    $info.EnvironmentVariables['OPENAI_API_KEY'] = ''
    $info.EnvironmentVariables['BOXLINE_AI_ENABLED'] = '0'
    $info.EnvironmentVariables.Remove('NODE_OPTIONS')
    $child = [System.Diagnostics.Process]::Start($info)
    $url = "http://127.0.0.1:$port"
    $health = $null
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        if ($child.HasExited) { throw "Server exited: $($child.StandardError.ReadToEnd())" }
        try { $health = Invoke-RestMethod -Uri "$url/api/team/health" -TimeoutSec 2; break } catch { Start-Sleep -Milliseconds 150 }
    }
    if (!$health.ok -or $health.initialized) { throw 'Fresh workspace health check failed.' }
    foreach ($route in @('/','/tessdata/eng.traineddata.gz','/tesseract/worker.min.js','/tesseract/core/tesseract-core-lstm.wasm.js')) {
        $response = Invoke-WebRequest -Uri ($url + $route) -UseBasicParsing -TimeoutSec 10
        if ($response.StatusCode -ne 200 -or $response.RawContentLength -lt 1) { throw "Invalid response for $route" }
    }
    $body = @{ name='Package Test'; setupToken='isolated-verification-token'; password='test-only-password-12345' } | ConvertTo-Json
    $created = Invoke-RestMethod -Uri "$url/api/team/bootstrap" -Method Post -ContentType 'application/json' -Body $body
    if ($created.user.role -ne 'admin') { throw 'First administrator setup failed.' }
    $login = @{ username='Package Test'; password='test-only-password-12345' } | ConvertTo-Json
    $signedIn = Invoke-RestMethod -Uri "$url/api/team/login" -Method Post -ContentType 'application/json' -Body $login -SessionVariable testSession
    if ($signedIn.user.role -ne 'admin') { throw 'Administrator sign-in failed.' }
    $orders = Invoke-RestMethod -Uri "$url/api/team/orders" -WebSession $testSession
    if (@($orders.orders).Count -ne 0) { throw 'The packaged workspace contains orders.' }
    Write-Output 'PASS: embedded payload, launcher extraction, offline assets, fresh setup, sign-in and empty workspace.'
} finally {
    if ($child) {
        try { if (!$child.HasExited) { $child.Kill(); $child.WaitForExit(5000) | Out-Null } } finally { $child.Dispose() }
    }
    if ((Test-Path -LiteralPath $testRoot) -and [System.IO.Path]::GetFileName($testRoot) -match '^pure-pack-verify-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $testRoot -Recurse -Force
    }
}
