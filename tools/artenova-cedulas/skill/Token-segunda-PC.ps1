# Solo para el operador en la PC ya configurada. No imprime ni copia el valor.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -AssemblyName System.Windows.Forms
$path = Join-Path $env:LOCALAPPDATA 'Artenova\Cedulas\acceso.dpapi'
if (!(Test-Path -LiteralPath $path)) { throw 'Ejecuta este archivo en la PC que ya tiene acceso.' }
$dialog = New-Object System.Windows.Forms.Form
$dialog.Text = 'Artenova | Configurar otra PC'
$dialog.Width = 510
$dialog.Height = 205
$dialog.FormBorderStyle = 'FixedDialog'
$dialog.StartPosition = 'CenterScreen'
$dialog.MaximizeBox = $false
$label = New-Object System.Windows.Forms.Label
$label.SetBounds(16,16,455,40)
$label.Text = 'Guarda el token compartido en tu gestor de contrasenas. No lo envies por chat. La ventana se cerrara en un minuto.'
$field = New-Object System.Windows.Forms.TextBox
$field.SetBounds(16,65,455,30)
$field.ReadOnly = $true
$field.UseSystemPasswordChar = $true
$show = New-Object System.Windows.Forms.CheckBox
$show.SetBounds(16,102,300,26)
$show.Text = 'Mostrar el token en esta pantalla'
$show.Add_CheckedChanged({ $field.UseSystemPasswordChar = !$show.Checked })
$dialog.Controls.AddRange(@($label,$field,$show))
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 60000
$timer.Add_Tick({ $dialog.Close() })
try {
    $raw = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path), $null, 'CurrentUser')
    $field.Text = [Text.Encoding]::ASCII.GetString($raw)
    [Array]::Clear($raw,0,$raw.Length)
    $timer.Start()
    [void]$dialog.ShowDialog()
} finally {
    $timer.Dispose()
    $field.Clear()
    $dialog.Dispose()
}
