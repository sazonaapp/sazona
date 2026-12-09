# Impresora térmica (comandera) en cocina y barra

Sazona imprime desde el navegador: no hace falta instalar nada de Sazona en la compu de la cocina.

1. **Impresora**: cualquier térmica USB o de red de 80 mm (o 58 mm) que Windows/Android reconozca como impresora (Epson TM-T20, 3nStar RPT, Gadnic, Hasar, etc.). Instalá el driver del fabricante y dejala como **impresora predeterminada**.
2. **Tamaño de papel**: en las preferencias del driver, papel de 80 mm (o 58 mm) y largo continuo.
3. **Abrir la pantalla de cocina en modo kiosco** (imprime sin preguntar):
   - Windows: crear un acceso directo con
     `"C:\Program Files\Google\Chrome\Application\chrome.exe" --kiosk --kiosk-printing https://TU-DOMINIO/TU-LOCAL/cocina`
   - Para la barra, lo mismo con `/barra`.
4. En la pantalla de cocina, activar **Imprimir comandas** (arriba) y elegir 80 mm o 58 mm. Desde ahí, cada comanda nueva sale sola.
5. Cada ticket tiene además un botón 🖨 para reimprimir.
6. El mozo puede **imprimir la cuenta** de una mesa (pre-cuenta, no válida como factura) desde el detalle de la mesa.

Si la impresión pide confirmación cada vez, Chrome no está en modo `--kiosk-printing` (cerrá todas las ventanas de Chrome y abrí desde el acceso directo).
Tablets Android: usar la app de la impresora (servicio de impresión) y Chrome; la impresión pide confirmar con un toque.
