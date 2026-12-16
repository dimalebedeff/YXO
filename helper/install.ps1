# Собирает помощник перетаскивания и показывает его Chrome. Права администратора не нужны, папка YXO может лежать где угодно.
# Удалить: install.ps1 -Remove
param([switch]$Remove)
$ErrorActionPreference = 'Stop'

$key = 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.yxo.drag'
$home_ = Join-Path $env:LOCALAPPDATA 'yxo' # отдельно от папки YXO, чтобы её можно было перенести
$exe = Join-Path $home_ 'yxo-drag.exe'
$manifest = Join-Path $home_ 'com.yxo.drag.json'

# Прежние номера расширения остаются разрешены: Chrome помнит папку такой, какой её добавили, даже если её переименовать
$known = @($manifest, (Join-Path $PSScriptRoot 'com.yxo.drag.json')) | Where-Object { Test-Path $_ } |
    ForEach-Object { (Get-Content $_ -Raw -Encoding UTF8 | ConvertFrom-Json).allowed_origins }
# До версии 0.8.0 помощник лежал рядом с этим файлом
Remove-Item (Join-Path $PSScriptRoot 'yxo-drag.exe'), (Join-Path $PSScriptRoot 'com.yxo.drag.json') -ErrorAction SilentlyContinue

$place = Join-Path $home_ 'folder.txt' # по нему помощник находит папку, которую надо обновить

if ($Remove) {
    # Работающий помощник держит свой файл открытым
    Get-Process yxo-drag -ErrorAction SilentlyContinue | Stop-Process -Force
    Start-Sleep -Milliseconds 300
    if (Test-Path $key) { Remove-Item $key }
    Remove-Item $exe, $manifest, $place, "$exe.*.old" -ErrorAction SilentlyContinue
    if ((Test-Path $home_) -and -not (Get-ChildItem $home_)) { Remove-Item $home_ }
    Write-Host 'Помощник удалён. Само расширение удаляется на странице chrome://extensions'
    return
}

$compiler = 'Framework64', 'Framework' |
    ForEach-Object { Join-Path $env:windir "Microsoft.NET\$_\v4.0.30319\csc.exe" } |
    Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $compiler) { throw 'Не найден компилятор .NET Framework 4, он входит в Windows 10 и 11' }
New-Item $home_ -ItemType Directory -Force | Out-Null
# Работающую программу нельзя перезаписать, но можно переименовать. Старые копии уберёт следующая установка
Remove-Item "$exe.*.old" -ErrorAction SilentlyContinue
if (Test-Path $exe) { Move-Item $exe "$exe.$([DateTime]::Now.Ticks).old" }
& $compiler -nologo -optimize -target:winexe "-out:$exe" -r:System.Web.Extensions.dll -r:System.IO.Compression.dll -r:System.IO.Compression.FileSystem.dll (Join-Path $PSScriptRoot 'yxo-drag.cs')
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

# Сам обновляется только выпуск с GitHub: в нём есть ключ. Исходники обновляют через git
if ($public) { [IO.File]::WriteAllText($place, (Split-Path $folder)) }
else { Remove-Item $place -ErrorAction SilentlyContinue }

$json = @{
    name = 'com.yxo.drag'
    description = 'yxo drag helper'
    path = $exe
    type = 'stdio'
    allowed_origins = @(@($known) + "chrome-extension://$id/" | Where-Object { $_ } | Select-Object -Unique)
} | ConvertTo-Json
[IO.File]::WriteAllText($manifest, $json, (New-Object Text.UTF8Encoding $false))

New-Item $key -Force | Out-Null
Set-Item $key $manifest

Write-Host ''
Write-Host 'Помощник установлен: он перетаскивает в DAW и обновляет расширение.' -ForegroundColor Green
Write-Host ''
Write-Host 'Если расширения YXO в Chrome ещё нет:'
Write-Host '  1. Открой в Chrome страницу chrome://extensions и включи «Режим разработчика» справа сверху.'
Write-Host '  2. Нажми «Загрузить распакованное расширение» и выбери папку:'
Write-Host "     $folder"
Write-Host 'Если уже есть, нажми на его карточке кнопку перезагрузки.'
