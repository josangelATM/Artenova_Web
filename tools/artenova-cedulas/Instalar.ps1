[CmdletBinding()]
param([string]$Perfil = [Environment]::GetFolderPath('UserProfile'), [switch]$SinConfigurar)
$ErrorActionPreference = 'Stop'
$perfilRaiz = (Resolve-Path -LiteralPath $Perfil).ProviderPath
$raiz = Join-Path $perfilRaiz '.agents\skills'
$destino = Join-Path $raiz 'artenova-cedulas'
$origen = Join-Path $PSScriptRoot 'artenova-cedulas'
if (!(Test-Path -LiteralPath "$origen\bin\Cedulas.exe")) { throw "Extrae todo el ZIP antes de instalar." }
if (Test-Path -LiteralPath $destino) {
    if (!(Test-Path -LiteralPath "$destino\version-artenova.txt")) { throw 'Ya existe otra skill en esa carpeta. Conservala y revisa el nombre.' }
}
$stage = Join-Path $perfilRaiz ('.art-' + [System.IO.Path]::GetRandomFileName())
Copy-Item -LiteralPath $origen -Destination $stage -Recurse
foreach ($linea in Get-Content -LiteralPath "$PSScriptRoot\contenido.sha256" -Encoding UTF8) {
    $hash, $archivo = $linea -split '  ', 2
    $ruta = Join-Path $stage $archivo
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $ruta).Hash -ne $hash) {
        throw "Archivo incompleto: $archivo. Vuelve a extraer el paquete."
    }
}
& "$stage\bin\Cedulas.exe" diagnostico
if ($LASTEXITCODE -ne 0) { throw 'El diagnostico fallo. La instalacion anterior sigue intacta.' }
New-Item -ItemType Directory -Path $raiz -Force | Out-Null
$backup = $null
if (Test-Path -LiteralPath $destino) {
    $backup = Join-Path $perfilRaiz ('.art-prev-' + [System.IO.Path]::GetRandomFileName())
    Move-Item -LiteralPath $destino -Destination $backup
}
try {
    Move-Item -LiteralPath $stage -Destination $destino
} catch {
    if ($backup -and !(Test-Path -LiteralPath $destino)) { Move-Item -LiteralPath $backup -Destination $destino }
    throw
}
Write-Output "Skill instalada en $destino"
if ($backup) { Write-Output "Respaldo anterior en $backup" }
if (!$SinConfigurar -and !$PSBoundParameters.ContainsKey("Perfil")) {
    & "$destino\Configurar.ps1"
}
Write-Output 'Abre un chat nuevo en Codex y escribe $artenova-cedulas.'
