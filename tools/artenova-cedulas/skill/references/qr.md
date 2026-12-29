# Reverso por API de Artenova

Ejecuta `& $exe estado`. Si falta acceso usa Configurar.cmd. Nunca solicites tokens por chat ni los incluyas en comandos. No visites la URL pública para verificarla porque sumaría un escaneo. No envíes mensajes de WhatsApp ni crees QR de prueba en producción.

## Placa nueva o pedido pendiente

1. Revisa en Pedido.json el tamaño, el texto de contacto completo, el fondo y el enlace de WhatsApp. Para Panamá se añade 507 al primer celular local. La tinta y el QR son blancos. Por defecto se imprime el color del frente, con el exterior y el orificio transparentes. Avisa si hay poco contraste o demasiadas líneas para el tamaño.
2. Con aprobación explícita del arte y del QR y estado pendiente_qr, ejecuta `& $exe placa $pedido --aprobado`. Si se interrumpe, reanuda la misma carpeta. La referencia evita duplicados. Una reedición con referencia_origen y url_qr conserva el QR y usa los valores guardados.
3. Verifica estado listo y revisa visualmente PNG y SVG. El programa verifica contactos, dimensiones, color y lectura de ambas imágenes. No entregues un reverso si falla la comprobación. Si hay un conflicto, consulta la placa de nuevo. Conserva el frente.

## Editar o reimprimir un QR existente

1. Ejecuta `& $exe consultar $referencia`. Usa los diez caracteres de la referencia del pedido o, para una URL exacta como https://artenovapty.com/q/demo000001, utiliza `token-demo000001`. Solo se admiten placas de WhatsApp activas. Comprueba URL, destino, tamaño y contactos con el pedido. Si falta la identificación o hay discrepancias, pregunta antes de seguir.
2. Guarda en `$entrada` un JSON temporal privado con url_qr y destino exactos. Para reimprimir añade únicamente `--reimprimir` al comando siguiente. Para editar incluye solo los campos que cambian. Ejemplo ficticio de cambio de texto y color:

```json
{"url_qr":"https://artenovapty.com/q/demo000001","destino":"https://wa.me/50760000000","datos_contacto":"Ana Pérez\n6000-1234","color_reverso":"azul","fondo_transparente":false}
```

    & $exe editar-reverso $referencia $entrada

3. Sin opciones el comando compara los datos sin guardar. Muestra al operador el antes y después completos, tamaño, URL y destino. Espera aprobación explícita. Usa el código de esa comparación en `& $exe editar-reverso $referencia $entrada --aprobar $codigo`. Si cambia la revisión, consulta otra vez y vuelve a pedir aprobación. El enlace, WhatsApp, tamaño, estado y escaneos se conservan. No generes un frente ni un QR nuevo.
4. Entrega los archivos de la carpeta nueva. Si se interrumpe tras guardar, consulta de nuevo antes de reintentar. Si los cambios ya están aplicados, reimprime con solo url_qr y destino. La reimpresión no modifica la web.
