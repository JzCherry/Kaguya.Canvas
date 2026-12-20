#requires -Version 7.0
param([string]$Session, [string]$Version, [string]$Runtime, [switch]$Official)
$ErrorActionPreference = 'Stop'
$history = Get-Content -LiteralPath "$PSScriptRoot/history.json" -Raw | ConvertFrom-Json -AsHashtable -NoEnumerate
$previous = $null
function ConvertTo-ComparableVersion([string]$v) {
    $parts = $v.Split('.')
    if ($parts.Count -eq 2) { return [version]("$v.0") }
    return [version]$v
}
foreach ($release in $history) {
    $parsedVer = if ($release.version -cmatch '^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:\.(0|[1-9]\d{0,4}))?$') { ConvertTo-ComparableVersion $release.version } else { $null }
    if (!$parsedVer -or ($previous -and $parsedVer -ge $previous) -or !$release.items.Count) { throw 'Invalid release history.' }
    $previous = $parsedVer
    $ids = @{}
    foreach ($note in $release.items) {
        if ($note.id -cnotmatch '^[a-z0-9-]{1,64}$' -or $ids.ContainsKey($note.id) -or
            $note.kind -cnotin @('新增','优化','修复') -or $note.level -cnotin @($null,'featured','required','silent') -or
            ($note.through -and $note.through -notmatch '^\d+\.\d+(?:\.\d+)?$') -or
            !$note.area -or !$note.text -or ($note.area + $note.text) -match '[<>\r\n]' -or
            $note.area.Length -gt 40 -or $note.text.Length -gt 500) { throw "Invalid release note in $previous" }
        $ids[$note.id] = $true
    }
}
$key = ''
if ($Official) {
    if ($Runtime -cne 'win-x64' -or $env:GITHUB_REPOSITORY -cne 'JzCherry/Kaguya.Canvas' -or
        $history[0].version -cne $Version) { throw 'Official repository, x64 and current release notes required.' }
    $key = $env:KAGUYA_UPDATE_PUBLIC_KEY
    $rsa = [Security.Cryptography.RSA]::Create()
    try {
        $read = 0
        $rsa.ImportSubjectPublicKeyInfo([Convert]::FromBase64String($key), [ref]$read)
        if ($rsa.KeySize -lt 3072 -or $key -cne [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo())) { throw 'Invalid update public key.' }
    } finally { $rsa.Dispose() }
}
$json = ConvertTo-Json -InputObject $history -Compress -Depth 10
[pscustomobject]@{Key=$key;History=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))}
