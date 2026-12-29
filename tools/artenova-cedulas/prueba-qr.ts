/** Genera reversos solo con la función de dibujo de la web, sin red ni base de datos. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { renderQrPlateSvg, renderQrPlatePng } from "../../apps/api/src/lib/qrPlate";

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error("Especificar una carpeta temporal");
  const url = "https://artenovapty.com/q/demo000001";
  for (const size of ["small", "medium", "large"]) {
    const input = {
      message: "Si estoy perdido por favor escanear el código o llamar a:",
      contactText: "6000-0000\n6000-0001",
      size, foregroundColor: "#FFFFFF", backgroundColor: "#40A3BE", transparentBackground: true,
    };
    for (const color of ["#123B91", "#D73360", "#383838", "#DA322D", "#369B40"]) {
      const plate = { ...input, transparentBackground: false, backgroundColor: color,
        contactText: "José & Ana\n6000-1234\n\n<Panamá>" };
      await writeFile(join(out, size + color + ".svg"), renderQrPlateSvg(url, plate));
      await writeFile(join(out, size + color + ".png"), await renderQrPlatePng(url, plate));
    }
    await writeFile(join(out, size + ".svg"), renderQrPlateSvg(url, input));
    await writeFile(join(out, size + ".png"), await renderQrPlatePng(url, input));
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
