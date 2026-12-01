# Prepara a Cursor Intelligence: verifica o Ollama e baixa o modelo padrão.
# Instalar o Ollama é uma ação externa: o script só instala com -Install.
param([switch]$Install, [string]$Model = 'qwen2.5:3b')

$ollama = (Get-Command ollama -ErrorAction SilentlyContinue).Source
if (-not $ollama) { $ollama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe' }
if (-not (Test-Path $ollama)) {
  if (-not $Install) {
    Write-Host 'Ollama não encontrado. Rode novamente com -Install (usa winget) ou instale por https://ollama.com.'
    Write-Host 'Sem o Ollama, o Cursor usa o classificador por regras.'
    exit 1
  }
  winget install --id Ollama.Ollama -e --accept-source-agreements --accept-package-agreements
  $ollama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
}

try { Invoke-RestMethod http://127.0.0.1:11434/api/version -TimeoutSec 3 | Out-Null }
catch { Start-Process -WindowStyle Hidden $ollama 'serve'; Start-Sleep -Seconds 3 }

& $ollama pull $Model
Write-Host "Pronto. Modelo $Model disponível para a Cursor Intelligence."
