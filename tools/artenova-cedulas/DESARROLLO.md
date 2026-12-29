# Cédulas portátiles de Artenova

El ZIP se genera en Windows x64. Las fuentes de la skill viven en `skill`. La compilación añade los moldeados de Silhouette de `apps/api/src/lib/qrPlateShapes.ts`, dos identificadores de Canva, las licencias y el ejecutable con sus dependencias. No copies el directorio de fuentes como sustituto del ZIP.

Desde la raíz, con Python 3.11 x64 y las dependencias del proyecto web instaladas, usa PowerShell. Define CANVA_CANINA y CANVA_FELINA en el entorno con los ID de los dos modelos horizontales aprobados de una página. No incluyas tokens de acceso.

```powershell
$src = 'tools/artenova-cedulas'
$build = Join-Path $env:TEMP ("artenova-" + [guid]::NewGuid().ToString("N"))
python -m venv "$build/venv"
$py = Join-Path $build "venv/Scripts/python.exe"
& $py -m pip install --only-binary=:all: -r "$src/requirements.txt"
& ./apps/api/node_modules/.bin/tsx.cmd "$src/prueba-qr.ts" $build
$env:ARTENOVA_TEST_QR = $build
& $py -B -m unittest discover -s $src -v
& $py -B "$src/empaquetar.py" --canina $env:CANVA_CANINA --felina $env:CANVA_FELINA --salida $build
```

Las pruebas de QR generan una dirección ficticia en memoria con el renderizador del servidor, sin crear registros ni realizar peticiones. Para verificar la instalación extrae el ZIP en un perfil de prueba, ejecuta `Instalar.ps1 -Perfil <carpeta-existente>` y prueba el binario sin acceso al entorno de Python.

Si se mueve una capa del diseño, revisar `modelos.json` frente a las coordenadas del documento leído en Canva, actualizar las pruebas y volver a generar el paquete. La numeración de capas puede cambiar al copiar. El exportador busca posiciones y tipos. Usa fotos y teléfonos ficticios para las pruebas. No guardes pedidos, capturas o archivos de producción en este repositorio.

## Integración 2.2

La aplicación Express usa PostgreSQL. Aplica las migraciones de Prisma antes de arrancar la API. La imagen de producción ya ejecuta db:deploy. Verifica que GET /api/health responda 200 y que GET /api/v1/cedulas/estado sin credenciales responda 401 con JSON. Un 404 indica que no está activa la versión nueva.

Las rutas administrativas GET, POST y DELETE /api/admin/cedulas/token usan sesión de administrador. GET devuelve el estado, POST con JSON vacío crea o renueva el token y DELETE lo revoca. El valor se muestra una vez. Los QR existentes y sus estadísticas se conservan al renovar el acceso.

El cliente usa Authorization Bearer en /api/v1/cedulas. GET /estado verifica la versión. POST /qrs recibe referencia, nombre, telefonos, tamano (small, medium o large) y destino de WhatsApp exacto. Devuelve 201 para un alta, 200 al repetir el mismo pedido y 409 si los datos difieren. GET /qrs/:referencia admite la referencia de la orden o token- seguido del identificador público para reimpresión. Los sufijos /plate.png y /plate.svg devuelven la placa. Las consultas no llaman al enlace de seguimiento.

La prueba de integración requiere PostgreSQL local desechable, base cedulas_test en 127.0.0.1 y DATABASE_URL apuntando solo a esa base. Ejecuta db:deploy, define CEDULAS_TEST_DB=1 y ejecuta pnpm --filter @artenova/api exec vitest run src/tests/cedulas.test.ts. Esta prueba genera y revoca claves en la base aislada.

Para instalar sin configurar sesiones usa Instalar.ps1 -SinConfigurar. Luego ejecuta Configurar.cmd desde el directorio instalado. El flujo de Canva usa la miniatura horizontal de la última edición. Alinear usa la página sin editar y la respuesta posterior al reemplazo de texto.

POST /qrs admite datos_contacto (hasta 200 caracteres), color_reverso (#RRGGBB) y fondo_transparente (false por defecto). PATCH /qrs/:referencia/placa exige url_qr, destino y revision de la consulta, junto con al menos uno de estos tres campos. La revisión también se admite en las descargas como ?revision=. Un 409 exige revisar de nuevo. La reimpresión usa exclusivamente GET. No se requieren cambios de esquema para esta versión.
