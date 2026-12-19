param(
    [Parameter(Mandatory = $true)][string]$NodeDirectory,
    [Parameter(Mandatory = $true)][string]$OutputFile,
    [switch]$SkipFrontendBuild
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nodeRoot = (Resolve-Path -LiteralPath $NodeDirectory).Path
$node = Join-Path $nodeRoot 'node.exe'
$nodeLicense = Join-Path $nodeRoot 'LICENSE'
if (!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath $nodeLicense -PathType Leaf)) {
    throw 'Provide an extracted official Windows x64 Node.js distribution with node.exe and LICENSE.'
}
$architecture = & $node -p 'process.arch'
if ($LASTEXITCODE -ne 0) { throw 'The bundled Node.js runtime could not run.' }
$version = & $node --version
if ($LASTEXITCODE -ne 0 -or $architecture -ne 'x64' -or $version -notmatch '^v(\d+)\.' -or [int]$Matches[1] -lt 22) {
    throw 'Node.js 22 or newer for Windows x64 is required.'
}
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The .NET Framework C# compiler was not found.' }
$output = if ([System.IO.Path]::IsPathRooted($OutputFile)) {
    [System.IO.Path]::GetFullPath($OutputFile)
} else {
    [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $OutputFile))
}
if (Test-Path -LiteralPath $output) { throw "Output already exists: $output" }
[System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($output)) | Out-Null
$temporaryRoot = [System.IO.Path]::GetTempPath().TrimEnd('\')
$stage = Join-Path $temporaryRoot ('pure-pack-package-' + [Guid]::NewGuid().ToString('N'))
$stageFull = [System.IO.Path]::GetFullPath($stage)
if (![System.IO.Path]::GetDirectoryName($stageFull).Equals($temporaryRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Unexpected staging directory.'
}
[System.IO.Directory]::CreateDirectory($stageFull) | Out-Null
try {
    Push-Location $repo
    try {
        if (!$SkipFrontendBuild) {
            & $node 'scripts/copy-ocr-assets.mjs'
            if ($LASTEXITCODE -ne 0) { throw 'OCR asset preparation failed.' }
            & $node 'node_modules/vite/bin/vite.js' 'build'
            if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed.' }
        }
        foreach ($required in @('dist/index.html','dist/tessdata/eng.traineddata.gz','dist/tesseract/worker.min.js','server/index.mjs')) {
            if (!(Test-Path -LiteralPath (Join-Path $repo $required) -PathType Leaf)) { throw "Missing $required" }
        }
        $payload = Join-Path $stageFull 'payload'
        [System.IO.Directory]::CreateDirectory($payload) | Out-Null
        Copy-Item -LiteralPath (Join-Path $repo 'dist') -Destination $payload -Recurse
        Copy-Item -LiteralPath (Join-Path $repo 'server') -Destination $payload -Recurse
        $source = Join-Path $payload 'src'
        [System.IO.Directory]::CreateDirectory($source) | Out-Null
        Get-ChildItem -LiteralPath (Join-Path $repo 'src') -Filter '*.mjs' -File | Copy-Item -Destination $source
        Copy-Item -LiteralPath $node -Destination (Join-Path $payload 'node.exe')
        $licenses = Join-Path $payload 'licenses'
        [System.IO.Directory]::CreateDirectory($licenses) | Out-Null
        Copy-Item -LiteralPath $nodeLicense -Destination (Join-Path $licenses 'Node.js.txt')
        foreach ($name in @('react','react-dom','pdfjs-dist','tesseract.js','tesseract.js-core','@tesseract.js-data/eng')) {
            $module = Join-Path (Join-Path $repo 'node_modules') $name
            if (Test-Path -LiteralPath $module) {
                $license = Get-ChildItem -LiteralPath $module -File | Where-Object { $_.Name -match '^(LICENSE|LICENCE|NOTICE)(\.|$)' }
                foreach ($file in $license) {
                    $safeName = $name.Replace('/','-').Replace('@','') + '-' + $file.Name
                    Copy-Item -LiteralPath $file.FullName -Destination (Join-Path $licenses $safeName)
                }
            }
        }
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $zip = Join-Path $stageFull 'payload.zip'
        [System.IO.Compression.ZipFile]::CreateFromDirectory($payload, $zip, [System.IO.Compression.CompressionLevel]::Optimal, $false)
        $buildId = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant().Substring(0,24)
        $idFile = Join-Path $stageFull 'build-id.txt'
        [System.IO.File]::WriteAllText($idFile, $buildId, (New-Object System.Text.UTF8Encoding($false)))
        $launcher = Join-Path $repo 'packaging/windows/Launcher.cs'
        $manifest = Join-Path $repo 'packaging/windows/app.manifest'
        $compileArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+',
            '/reference:System.dll','/reference:System.Core.dll','/reference:System.Drawing.dll',
            '/reference:System.Windows.Forms.dll','/reference:System.IO.Compression.dll',
            ("/win32manifest:$manifest"),("/resource:$zip,PurePackPayload"),
            ("/resource:$idFile,PurePackBuildId"),("/out:$output"),$launcher)
        & $compiler @compileArgs
        if ($LASTEXITCODE -ne 0) { throw 'Windows launcher compilation failed.' }
        Write-Output "Built $output"
        Write-Output "SHA256 $((Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash)"
    } finally { Pop-Location }
} finally {
    if ((Test-Path -LiteralPath $stageFull) -and [System.IO.Path]::GetFileName($stageFull) -match '^pure-pack-package-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $stageFull -Recurse -Force
    }
}
