# =====================================================================
#  Ponte CH -> Painel Corsani (contas a pagar)
#
#  Roda no servidor da loja. Le o contas a pagar no CH (Integrador BI),
#  na rede interna, e ENVIA para o painel por HTTPS. Nenhuma porta da
#  loja precisa ficar aberta para a internet.
#
#  Instalacao:
#   1. Copie este arquivo para C:\CorsaniPonte\ponte-ch.ps1
#   2. Preencha as 3 linhas de CONFIGURACAO abaixo e salve.
#   3. Rode uma vez (PowerShell como administrador):
#        powershell -ExecutionPolicy Bypass -File C:\CorsaniPonte\ponte-ch.ps1
#      Na primeira vez ele cria a chave da ponte e mostra o que colar
#      no Easypanel (CH_PUSH_KEY). Depois de Implantar, rode de novo.
#   4. Na segunda vez ele envia os titulos e cria sozinho as tarefas
#      agendadas do Windows: uma nos horarios abaixo ($Horarios) e outra
#      que confere a cada minuto se alguem clicou em "Atualizar do CH"
#      no painel (so le o CH quando houver pedido).
# =====================================================================

param([switch]$Pedido)   # usado pela tarefa de pedidos (a cada minuto)

# ---------------- CONFIGURACAO ----------------
$ChToken   = 'COLE_AQUI_O_TOKEN_DO_INTEGRADOR_BI'   # CHServer > Configuracoes > Integrador BI
$Cnpj      = '00.000.000/0000-00'                    # CNPJ da estrutura principal
$Empresa   = '1'                                     # chave da empresa no CH
$ChUrl     = 'http://localhost:8080'                 # CHServerWeb neste servidor
$PainelUrl = 'https://painel.corsani.com.br'
$Horarios  = '08:30', '12:00', '15:00', '18:00'     # quando atualizar o painel
# ----------------------------------------------

$ErrorActionPreference = 'Stop'
$Script   = $MyInvocation.MyCommand.Path
$Pasta    = Split-Path -Parent $Script
$ArqChave = Join-Path $Pasta 'chave-ponte.txt'
$ArqLog   = Join-Path $Pasta 'ponte-ch.log'
$DiasAtras = 180; $DiasFrente = 365; $Bloco = 62
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Utf8 = New-Object System.Text.UTF8Encoding($false)

function Log($msg) {
  $linha = (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $msg
  Write-Host $linha
  try {
    Add-Content -Path $ArqLog -Value $linha -Encoding UTF8
    $l = Get-Content $ArqLog -ErrorAction SilentlyContinue
    if ($l.Count -gt 2000) { $l | Select-Object -Last 1000 | Set-Content $ArqLog -Encoding UTF8 }
  } catch { }
}

# ---------- chave da ponte (criada uma unica vez) ----------
if (-not (Test-Path $ArqChave)) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $nova = -join ($bytes | ForEach-Object { $_.ToString('x2') })
  [IO.File]::WriteAllText($ArqChave, $nova, $Utf8)
  Write-Host ''
  Write-Host '=================================================================' -ForegroundColor Yellow
  Write-Host ' Chave da ponte criada em' $ArqChave -ForegroundColor Yellow
  Write-Host ''
  Write-Host ' No Easypanel: projeto corsani > app painel > Ambiente, adicione:'
  Write-Host ''
  Write-Host "   CH_PUSH_KEY=$nova" -ForegroundColor Green
  Write-Host ''
  Write-Host ' Salve, clique em Implantar e rode este script de novo.'
  Write-Host ' Nao compartilhe esta chave (nao mande por WhatsApp/e-mail).'
  Write-Host '=================================================================' -ForegroundColor Yellow
  exit 0
}
$Chave = ([IO.File]::ReadAllText($ArqChave)).Trim()

function Enviar($json) {
  $r = Invoke-WebRequest -Uri ($PainelUrl.TrimEnd('/') + '/api/ch/push') -Method Post -UseBasicParsing -TimeoutSec 120 `
        -Headers @{ Authorization = "Bearer $Chave" } -ContentType 'application/json; charset=utf-8' -Body $Utf8.GetBytes($json)
  return $Utf8.GetString($r.RawContentStream.ToArray())
}
# tarefa que confere a cada minuto se o painel pediu atualizacao (botao "Atualizar do CH")
function AgendarPedidos {
  $nome = 'Corsani - Ponte CH (pedidos)'
  if (Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue) { return }
  try {
    $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Script + '" -Pedido')
    # todo dia a 00:00, repetindo a cada 1 minuto ate 23:59
    $gat = New-ScheduledTaskTrigger -Daily -At '00:00'
    $gat.Repetition = (New-ScheduledTaskTrigger -Once -At '00:00' -RepetitionInterval (New-TimeSpan -Minutes 1) -RepetitionDuration (New-TimeSpan -Hours 23 -Minutes 59)).Repetition
    $conf = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
    $quem = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName $nome -Trigger $gat -Action $acao -Settings $conf -Principal $quem -ErrorAction Stop | Out-Null
    Start-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
    Log ('Tarefa agendada "' + $nome + '" criada: confere pedidos do painel a cada minuto.')
    Write-Host (' OK! O botao "Atualizar do CH" do painel passa a funcionar sozinho.') -ForegroundColor Green
  } catch {
    Log ('ERRO AO AGENDAR PEDIDOS: ' + $_.Exception.Message)
    Write-Host ' Nao consegui criar a tarefa de pedidos. Rode o PowerShell como administrador.' -ForegroundColor Red
  }
}

# cria (ou acerta) a tarefa agendada com os horarios da configuracao
function Agendar {
  $nome  = 'Corsani - Ponte CH'
  $horas = ($Horarios -join ', ')
  try {
    $acao = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $Script + '"')
    $gat  = @($Horarios | ForEach-Object { New-ScheduledTaskTrigger -Daily -At $_ })
    $conf = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
    $quem = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    $atual = Get-ScheduledTask -TaskName $nome -ErrorAction SilentlyContinue
    if ($atual) {
      $tem = @($atual.Triggers | ForEach-Object { ([datetime]$_.StartBoundary).ToString('HH:mm') }) -join ', '
      if ($tem -eq $horas -and $atual.Principal.UserId -match 'SYSTEM' -and $atual.State -ne 'Disabled') { return }
      Unregister-ScheduledTask -TaskName $nome -Confirm:$false -ErrorAction Stop
    }
    Register-ScheduledTask -TaskName $nome -Trigger $gat -Action $acao -Settings $conf -Principal $quem -ErrorAction Stop | Out-Null
    Log ('Tarefa agendada "' + $nome + '" criada: todos os dias as ' + $horas + ' (roda mesmo sem ninguem logado).')
    Write-Host ''
    Write-Host (' OK! A tarefa "' + $nome + '" vai rodar todos os dias as ' + $horas + '.') -ForegroundColor Green
  } catch {
    Log ('ERRO AO AGENDAR: ' + $_.Exception.Message)
    Write-Host ''
    Write-Host '=================================================================' -ForegroundColor Red
    Write-Host ' Os titulos foram enviados, mas NAO consegui criar a tarefa agendada.' -ForegroundColor Red
    Write-Host ' Feche esta janela, clique com o botao direito no PowerShell,' -ForegroundColor Red
    Write-Host ' escolha "Executar como administrador" e rode o script de novo.' -ForegroundColor Red
    Write-Host '=================================================================' -ForegroundColor Red
  }
}

function MsgDoErro($e) {
  $m = $e.Exception.Message
  if ($e.ErrorDetails -and $e.ErrorDetails.Message) {
    try { $m = ($e.ErrorDetails.Message | ConvertFrom-Json).error } catch { $m = $e.ErrorDetails.Message }
  }
  return $m
}

# pergunta ao painel se ha pedido de atualizacao e desde quando ler o CH (o painel pede desde a abertura da loja)
$p = $null
try {
  $r = Invoke-WebRequest -Uri ($PainelUrl.TrimEnd('/') + '/api/ch/pedido') -UseBasicParsing -TimeoutSec 30 -Headers @{ Authorization = "Bearer $Chave" }
  $p = $Utf8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json
} catch { }

if ($Pedido) {
  # chamada da tarefa de pedidos: so segue para ler o CH se alguem pediu no painel
  if (-not $p -or -not $p.pending) { exit 0 }   # sem pedido, ou painel fora do ar: tenta de novo no proximo minuto
  Log 'Pedido de atualizacao feito no painel.'
} else {
  # as tarefas sao criadas (ou conferidas) em toda execucao normal, antes de ler o CH
  Agendar
  AgendarPedidos
}

try {
  if ($ChToken -like 'COLE_AQUI*') { throw 'Preencha o token do Integrador BI no topo do script (ChToken).' }
  $CnpjNum = ($Cnpj -replace '\D', '')
  if ($CnpjNum.Length -ne 14) { throw 'CNPJ invalido no topo do script (precisa ter 14 numeros).' }

  $hoje = (Get-Date).Date
  $de = $hoje.AddDays(-$DiasAtras); $ate = $hoje.AddDays($DiasFrente)
  $inv = [Globalization.CultureInfo]::InvariantCulture
  if ($p -and $p.desde) { try { $d = [datetime]::ParseExact([string]$p.desde, 'yyyy-MM-dd', $inv); if ($d -lt $de) { $de = $d } } catch { } }
  $partes = New-Object System.Collections.Generic.List[string]
  $a = $de
  while ($a -le $ate) {
    $b = $a.AddDays($Bloco - 1); if ($b -gt $ate) { $b = $ate }
    $url = '{0}/datasnap/rest/TCHAPI/Pagar/{1}/{2}/{3}/{4}' -f $ChUrl.TrimEnd('/'), $CnpjNum, [Uri]::EscapeDataString($Empresa), $a.ToString('dd.MM.yyyy', $inv), $b.ToString('dd.MM.yyyy', $inv)
    try {
      $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 90 -Headers @{ 'X-Token' = $ChToken; 'X-ChaveEmpresa' = $Empresa; Accept = 'application/json' }
    } catch {
      $st = $null; try { $st = [int]$_.Exception.Response.StatusCode } catch { }
      if ($st -eq 401 -or $st -eq 403) { throw 'O CH recusou o token (X-Token). Confira o token em CHServer > Configuracoes > Integrador BI.' }
      throw ('Nao foi possivel ler o CH em ' + $ChUrl + ': ' + $_.Exception.Message)
    }
    $txt = $Utf8.GetString($r.RawContentStream.ToArray()).Trim().TrimStart([char]0xFEFF)
    if (-not $txt.StartsWith('{')) { throw 'O CH devolveu uma resposta que nao e JSON.' }
    $partes.Add($txt)
    $a = $b.AddDays(1)
  }

  # repassa a resposta do CH como veio (sem reconverter), em um unico envio
  $corpo = '{"kind":"pagar","from":"' + $de.ToString('yyyy-MM-dd', $inv) + '","to":"' + $ate.ToString('yyyy-MM-dd', $inv) + '","ch":[' + ($partes -join ',') + ']}'
  try { $resp = Enviar $corpo | ConvertFrom-Json }
  catch { throw ('O painel recusou o envio: ' + (MsgDoErro $_)) }
  Log ("OK: {0} titulos enviados ao painel." -f $resp.count)
}
catch {
  $msg = if ($_.Exception -and $_.Exception.Message) { $_.Exception.Message } else { "$_" }
  Log ('ERRO: ' + $msg)
  # avisa o painel para aparecer na tela de contas a pagar (se o painel estiver acessivel)
  if (-not ($msg -like 'O painel recusou*')) {
    try { Enviar (@{ kind = 'erro'; message = $msg } | ConvertTo-Json -Compress) | Out-Null } catch { }
  }
  exit 1
}
