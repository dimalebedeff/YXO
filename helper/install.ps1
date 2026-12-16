# Собирает помощник перетаскивания и показывает его Chrome. Права администратора не нужны, папка yxo может лежать где угодно.
# Удалить: install.ps1 -Remove
param([switch]$Remove)
$ErrorActionPreference = 'Stop'

$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.yxo.drag'
$home_ = Join-Path $env:LOCALAPPDATA 'yxo' # отдельно от папки yxo, чтобы её можно было перенести
$exe = Join-Path $home_ 'yxo-drag.exe'
$manifest = Join-Path $home_ 'com.yxo.drag.json'

# Работающий помощник держит свой файл открытым
Get-Process yxo-drag -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 300
# До версии 0.8.0 помощник лежал рядом с этим файлом
Remove-Item (Join-Path $PSScriptRoot 'yxo-drag.exe'), (Join-Path $PSScriptRoot 'com.yxo.drag.json') -ErrorAction SilentlyContinue

if ($Remove) {
    if (Test-Path $key) { Remove-Item $key }
    Remove-Item $exe, $manifest -ErrorAction SilentlyContinue
    if ((Test-Path $home_) -and -not (Get-ChildItem $home_)) { Remove-Item $home_ }
    Write-Host 'Помощник удалён. Само расширение удаляется на странице chrome://extensions'
    return
}

$compiler = 'Framework64', 'Framework' |
    ForEach-Object { Join-Path $env:windir "Microsoft.NET\$_\v4.0.30319\csc.exe" } |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $compiler) { throw 'Не найден компилятор .NET Framework 4, он входит в Windows 10 и 11' }
New-Item $home_ -ItemType Directory -Force | Out-Null
& $compiler -nologo -optimize -target:winexe "-out:$exe" -r:System.Web.Extensions.dll (Join-Path $PSScriptRoot 'yxo-drag.cs')
if ($LASTEXITCODE -ne 0) { throw 'Помощник не собрался' }

# Номер расширения Chrome выводит из ключа в manifest.json, а если ключа нет, из пути к папке
function Get-Id([byte[]]$bytes) {
    $hash = [Security.Cryptography.SHA256]::Create().ComputeHash($bytes)
    -join ($hash[0..15] | ForEach-Object { [char](97 + ($_ -shr 4)); [char](97 + ($_ -band 15)) })
}
$folder = (Get-Item (Join-Path $PSScriptRoot '..\extension')).FullName
$public = (Get-Content (Join-Path $folder 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).key
if ($public) {
    $id = Get-Id ([Convert]::FromBase64String($public))
} else {
    $id = Get-Id ([Text.Encoding]::Unicode.GetBytes($folder.Substring(0, 1).ToUpper() + $folder.Substring(1)))
}

$json = @{
    name = 'com.yxo.drag'
    description = 'yxo drag helper'
    path = $exe
    type = 'stdio'
    allowed_origins = @("chrome-extension://$id/")
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json, (New-Object Text.UTF8Encoding $false))

New-Item $key -Force | Out-Null
Set-Item $key $manifest

Write-Host ''
Write-Host 'Помощник для перетаскивания в DAW установлен.' -ForegroundColor Green
Write-Host ''
Write-Host 'Если расширения yxo в Chrome ещё нет:'
Write-Host '  1. Открой в Chrome страницу chrome://extensions и включи «Режим разработчика» справа сверху.'
Write-Host '  2. Нажми «Загрузить распакованное расширение» и выбери папку:'
Write-Host "     $folder"
Write-Host 'Если уже есть, нажми на его карточке кнопку перезагрузки.'
