[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Carpeta,
    [Parameter(Mandatory)][string]$Diseno,
    [Parameter(Mandatory,ValueFromPipeline)][string]$Url
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Net.Http
$pedido = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $Carpeta 'Pedido.json') | ConvertFrom-Json
$modelos = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $PSScriptRoot 'modelos.json') | ConvertFrom-Json
if ($Diseno -notmatch '^D[a-zA-Z0-9_-]+$' -or $pedido.canva_id -cne $Diseno) {
    throw 'Verifica el ID de la copia aprobada en Pedido.json.'
}
$uri = [uri]$Url
if ($uri.Scheme -ne 'https' -or $uri.Host -ne 'media.canva.com' -or !$uri.IsDefaultPort -or $uri.UserInfo -or
    !$uri.AbsolutePath.StartsWith('/v2/document-image/') -or !($uri.AbsolutePath.Split('/') -ccontains "id:$Diseno")) {
    throw 'Usa la vista previa de la copia correcta devuelta por Canva.'
}
$modelo = $modelos.modelos.($pedido.especie)
if (!$modelo) { throw 'Especie incorrecta.' }
$handler = New-Object System.Net.Http.HttpClientHandler
$handler.AllowAutoRedirect = $false
$client = [System.Net.Http.HttpClient]::new($handler)
$client.MaxResponseContentBufferSize = 10000000
$client.Timeout = [TimeSpan]::FromSeconds(25)
try {
    try { $bytes = $client.GetByteArrayAsync($uri).GetAwaiter().GetResult() }
    catch { throw 'Vuelve a solicitar la vista previa de Canva.' }
    $stream = [IO.MemoryStream]::new($bytes)
    $imagen = [Drawing.Bitmap]::new($stream)
    $sx = $imagen.Width / 794
    $sy = $imagen.Height / 1123
    if ($imagen.Width -lt 300 -or [Math]::Abs($sx / $sy - 1) -gt 0.01) { throw 'Revisa la pagina A4.' }
    $x,$y,$w,$h = $modelo.capas.base
    $color = $imagen.GetPixel([int](($x + $w/2)*$sx),[int](($y+22)*$sy))
    $esperado = [Drawing.ColorTranslator]::FromHtml($modelos.colores.($pedido.color))
    foreach ($canal in 'R','G','B') {
        if ([Math]::Abs($color.$canal - $esperado.$canal) -gt 55) { throw 'Revisa el color o actualiza la vista previa.' }
    }
    $margen = [Math]::Round($imagen.Width * 0.018)
    $rect = [Drawing.Rectangle]::FromLTRB([Math]::Floor($x*$sx)-$margen,[Math]::Floor($y*$sy)-$margen,
        [Math]::Ceiling(($x+$w)*$sx)+$margen,[Math]::Ceiling(($y+$h)*$sy)+$margen)
    $foto = $imagen.Clone($rect,[Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $nombre = ($pedido.nombre -replace '[^\p{L}\p{N}]+','-').Trim('-')
    $destino = Join-Path $Carpeta "$nombre-Foto.png"
    $foto.Save($destino,[Drawing.Imaging.ImageFormat]::Png)
    Write-Output $destino
} finally {
    foreach ($item in @($foto,$imagen,$stream,$client)) { if ($item) { $item.Dispose() } }
}
