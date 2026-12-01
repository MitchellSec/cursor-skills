# Inicialização automática opcional do agente local do Cursor no Windows.
# Cria (ou remove, com -Remove) um atalho na pasta Inicializar do usuário. Não exige administrador.
param([switch]$Remove)

$startup = [Environment]::GetFolderPath('Startup')
$shortcut = Join-Path $startup 'Cursor Agent.lnk'

if ($Remove) {
  if (Test-Path $shortcut) { Remove-Item $shortcut -Confirm:$false; Write-Host 'Inicialização automática removida.' }
  else { Write-Host 'A inicialização automática não estava ativa.' }
  exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$shell = New-Object -ComObject WScript.Shell
$lnk = $shell.CreateShortcut($shortcut)
$lnk.TargetPath = $npm
$lnk.Arguments = 'start'
$lnk.WorkingDirectory = $root
$lnk.WindowStyle = 7  # minimizado
$lnk.Description = 'Agente local do Cursor (127.0.0.1:4317)'
$lnk.Save()
Write-Host "Agente configurado para iniciar com o Windows: $shortcut"
Write-Host 'Para desfazer: .\scripts\install-autostart.ps1 -Remove'
