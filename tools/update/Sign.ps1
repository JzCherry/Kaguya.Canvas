#requires -Version 7.0
param([Parameter(Mandatory)][string]$Version, [Parameter(Mandatory)][string]$Directory)
$ErrorActionPreference = 'Stop'
$history = Get-Content -LiteralPath "$PSScriptRoot/history.json" -Raw | ConvertFrom-Json -AsHashtable -NoEnumerate
if ($Version -cnotmatch '^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:\.(0|[1-9]\d{0,4}))?$' -or $history[0].version -cne $Version) {
    throw 'Missing reviewed notes for this release.'
}
$issued = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$release = [ordered]@{
    schema = 1
    product = 'JzCherry/Kaguya.Canvas'
    runtime = 'win-x64'
    version = $Version
    issued = $issued
    expires = $issued + 180 * 86400
    notes = @($history[0].items)
}
$checksums = foreach ($edition in 'Lite','Full') {
    $filename = "Kaguya.Canvas-v$Version-win-x64-$edition.exe"
    $file = Get-Item -LiteralPath (Join-Path $Directory $filename)
    $label = if ($edition -eq 'Lite') { '轻量版' } else { '完整版' }
    $reader = [IO.BinaryReader]::new($file.OpenRead())
    try {
        $reader.BaseStream.Position = 60
        $reader.BaseStream.Position = $reader.ReadUInt32()
        if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { throw 'Expected x64 executable.' }
    } finally { $reader.Dispose() }
    if ($file.Length -lt 1MB -or $file.Length -gt 512MB -or
        $file.VersionInfo.ProductName -cne "辉夜姬.Canvas V$Version $label" -or
        $file.VersionInfo.ProductVersion.Split('+')[0] -cne $Version) { throw "Unexpected release binary $filename" }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file.FullName).Hash
    $release[$edition] = [ordered]@{
        size = $file.Length
        sha256 = $hash
        desktop = $(if ($edition -ceq 'Lite') { 10 } else { 0 })
    }
    "$($hash.ToLowerInvariant())  $filename"
}
if ($release.Full.size -le $release.Lite.size) { throw 'Unexpected package sizes.' }
$body = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $release -Depth 10 -Compress))
$rsa = [Security.Cryptography.RSA]::Create()
try {
    $read = 0
    $rsa.ImportPkcs8PrivateKey([Convert]::FromBase64String($env:KAGUYA_UPDATE_PRIVATE_KEY), [ref]$read)
    if ($rsa.KeySize -lt 3072 -or [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo()) -cne $env:KAGUYA_UPDATE_PUBLIC_KEY) {
        throw 'Update key mismatch.'
    }
    $signature = $rsa.SignData($body, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pss)
} finally {
    $rsa.Dispose()
    $env:KAGUYA_UPDATE_PRIVATE_KEY = $null
}
$envelope = ConvertTo-Json -Compress -InputObject ([ordered]@{
    payload = [Convert]::ToBase64String($body)
    signature = [Convert]::ToBase64String($signature)
})
if ($envelope.Length -gt 262144) { throw 'Update manifest too large.' }
[IO.File]::WriteAllText((Join-Path $Directory 'update.json'), $envelope)
$checksums | Set-Content -LiteralPath (Join-Path $Directory 'SHA256SUMS.txt') -Encoding utf8
$i = 0
foreach ($note in $release.notes) {
    $i++
    $label = "$($note.kind)【$($note.area)】"
    if ($note.kind -eq '新增') { "$i. **$label**  "; "   $($note.text)" }
    else { "$i. $label$($note.text)" }
}
