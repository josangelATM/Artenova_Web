[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'bin\Cedulas.exe'
if (Test-Path -LiteralPath "$env:LOCALAPPDATA\Artenova\Cedulas\acceso.dpapi") {
    & $exe estado
    $activo = ($LASTEXITCODE -eq 0)
} else { $activo = $false }
if (!$activo) {
    Write-Host 'Usa el token compartido de Artenova. Presiona Enter para omitirlo.'
    & $exe configurar
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Token pendiente. Reintenta con Configurar.cmd.' }
}
$codex = Get-Command codex.exe -ErrorAction SilentlyContinue
if (!$codex) {
    Write-Warning 'Instala la CLI de Codex y vuelve a ejecutar Configurar.cmd.'
    return
}
$name = 'canva-artenova'
$url = 'https://mcp.canva.com/mcp'
$servers = & $codex.Source mcp list --json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'No se pudo consultar la configuracion MCP de Codex.' }
$server = $servers | Where-Object { $_.name -eq $name }
if (!$server) {
    & $codex.Source mcp add $name --url $url
} elseif ($server.transport.url -ne $url -or !$server.enabled) {
    throw 'Revisa el servidor canva-artenova en Codex. No se ha cambiado su configuracion.'
} elseif ($server.auth_status -notin @('oauth', 'o_auth')) {
    & $codex.Source mcp login $name
}
if ($LASTEXITCODE -ne 0) { Write-Warning 'Canva pendiente. Ejecuta codex mcp login canva-artenova.' }
Write-Host 'Comprueba que Canva tambien este conectado en Codex y abre un chat nuevo.'
