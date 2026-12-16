# Собирает помощник перетаскивания и показывает его Chrome. Права администратора не нужны.
# Удалить: powershell -ExecutionPolicy Bypass -File install.ps1 -Remove
param([switch]$Remove)
$ErrorActionPreference = 'Stop'

$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.yxo.drag'
$exe = Join-Path $PSScriptRoot 'yxo-drag.exe'
$manifest = Join-Path $PSScriptRoot 'com.yxo.drag.json'

if ($Remove) {
    if (Test-Path $key) { Remove-Item $key }
    Remove-Item $exe, $manifest -ErrorAction SilentlyContinue
    Write-Host 'yxo: removed'
    return
}

# Работающий помощник держит свой файл открытым
Get-Process yxo-drag -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Stop-Process -Force
Start-Sleep -Milliseconds 300
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" -nologo -optimize -target:winexe "-out:$exe" -r:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'yxo-drag.cs')
if ($LASTEXITCODE -ne 0) { throw 'yxo: build failed' }

# Chrome выводит номер распакованного расширения из пути к его папке
$folder = (Get-Item (Join-Path $PSScriptRoot '..\extension')).FullName
$folder = $folder.Substring(0, 1).ToUpper() + $folder.Substring(1)
$hash = [Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::Unicode.GetBytes($folder))
$id = -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })

$json = @{
    name = 'com.yxo.drag'
    description = 'yxo drag helper'
    path = $exe
    type = 'stdio'
    allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json) # без BOM

New-Item $key -Force | Out-Null
Set-Item $key $manifest
Write-Host "yxo: installed for extension $id"
