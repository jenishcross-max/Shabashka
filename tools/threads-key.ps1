# Долгий ключ Threads с правом удалять посты (README, «Ключи для удаления»).
#
# Генератор маркеров в настройках Threads API просит только пять прав, без threads_delete. Полный набор даёт
# Graph API Explorer, но его ключ живёт два часа. Здесь он меняется на долгий, на 60 дней.
#
# Программа ждёт, пока вы скопируете секрет приложения Threads и ключ из Explorer, в любом порядке. Готовый
# ключ кладёт в буфер обмена. На экран и на диск ничего секретного не пишет, отправляет только в Threads.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$api = 'https://graph.threads.net'

function Invoke-Threads($Path, $Query) {
  $pairs = $Query.GetEnumerator() | ForEach-Object { $_.Key + '=' + [Uri]::EscapeDataString($_.Value) }
  try {
    Invoke-RestMethod -Uri "$api/$($Path)?$($pairs -join '&')" -TimeoutSec 30
  } catch {
    $why = $_.Exception.Message
    try { $why = ($_.ErrorDetails.Message | ConvertFrom-Json).error.message } catch {}
    throw "Threads ответил: $why"
  }
}

function Get-Rights($Key) {
  (Invoke-Threads 'v1.0/debug_token' @{ input_token = $Key; access_token = $Key }).data
}

$secret = ''
$short = ''
$long = $null
$seen = @()
Write-Host ''
Write-Host 'Жду, пока вы скопируете:'
Write-Host '  1. секрет приложения Threads'
Write-Host '  2. ключ из Graph API Explorer'
$until = (Get-Date).AddMinutes(60)
while (-not $long) {
  if ((Get-Date) -gt $until) { Write-Host 'Не дождался. Запустите ещё раз.'; return }
  Start-Sleep -Milliseconds 400
  $text = "$(Get-Clipboard -Raw -ErrorAction SilentlyContinue)".Trim()
  if ($seen -notcontains $text) {
    if ($text -match '^[0-9a-f]{32}$') {
      $seen += $text; $secret = $text
      Write-Host '[+] секрет получен'
    } elseif ($text -match '^TH[A-Za-z0-9_-]{80,}$') {
      $seen += $text
      # В буфере часто остаётся прежний ключ, без права удалять: его не берём и ждём дальше.
      try {
        if ((Get-Rights $text).scopes -contains 'threads_delete') { $short = $text; Write-Host '[+] ключ получен' }
        else { Write-Host '[-] это прежний ключ, без права удалять. Жду ключ из Graph API Explorer' }
      } catch { Write-Host "[-] этот ключ не подошёл, жду другой. $($_.Exception.Message)" }
    }
  }
  if ($secret -and $short) {
    try {
      $long = Invoke-Threads 'access_token' @{ grant_type = 'th_exchange_token'; client_secret = $secret; access_token = $short }
      $info = Get-Rights $long.access_token
    } catch {
      Write-Host "[-] обмен не вышел. $($_.Exception.Message)"
      Write-Host '    Скопируйте секрет приложения Threads ещё раз: он короткий, 32 знака, и стоит рядом с ID приложения Threads.'
      $long = $null; $seen = @($secret, $short); $secret = ''
    }
  }
}

$days = [math]::Floor($long.expires_in / 86400)
if ($info.scopes -notcontains 'threads_delete' -or $days -lt 30) {
  Write-Host "Не вышло: ключ на $days дн., права: $($info.scopes -join ', '). На Render его не вставляйте."
  return
}
Set-Clipboard -Value $long.access_token
Write-Host "Готово: ключ на $days дн., с правом удалять. Он уже скопирован."
Write-Host 'Вставьте его на Render в THREADS_ACCESS_TOKEN и сохраните.'
