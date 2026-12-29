"""Run with unittest. Set ARTENOVA_TEST_QR to the local prueba-qr.ts output for integration tests."""
import os
from pathlib import Path
import tempfile
import unittest
import xml.etree.ElementTree as ET
from PIL import Image, ImageDraw
import exportador as app

ORDER = dict(nombre="Ángel de León", fecha="29/02/2024", especie="canina", sexo="Macho",
             telefonos=["6000-0000", "6000-0001"], raza="Mestizo", tamano="mediana", color="azul", qr=True)
LINK = "https://www.canva.com/d/ensayo"
CODE = "https://artenovapty.com/q/demo000001"


def fixture(order):
    img = Image.new("RGBA", (794, 1123), "white")
    model = app.CONFIG["modelos"][order["especie"]]
    left, top, w, h = map(round, model["capas"]["base"])
    base = app.shape_image(app.SHAPES["large"], app.CONFIG["colores"][order["color"]], w)
    img.alpha_composite(base.resize((w, h)), (left, top))
    x, y, iw, ih = map(round, model["capas"]["interior"])
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((x, y, x+iw, y+ih), radius=45, fill="#efecea")
    draw.text((x + 55, y + 115), "Prueba de Artes", fill="black")
    return img


class Tests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)

    def test_orders(self):
        d = app.normalize(dict(ORDER, tamano="Pequeña", nombre="Luna Pérez"))
        self.assertEqual((d["tamano"], d["firma"], d["destino"]), ("pequena", "Luna P.", "https://wa.me/50760000000"))
        self.assertEqual(app.normalize(dict(ORDER, telefonos=["+34 612 345 678"]))["destino"], "https://wa.me/34612345678")
        for changes in [dict(telefonos=[]), dict(fecha="29/02/2025"), dict(color="dorado"),
                        dict(telefonos=["invalido"]), dict(qr="no"), dict(sexo=None)]:
            with self.assertRaises(ValueError):
                app.normalize(dict(ORDER, **changes))
        self.assertNotEqual(app.prepare(ORDER, self.out), app.prepare(ORDER, self.out))

    def test_contacts(self):
        d = app.normalize(ORDER)
        self.assertFalse(d["fondo_transparente"])
        self.assertEqual(d["color_reverso"], "#123B91")
        self.assertEqual(d["datos_contacto"], "\n".join(ORDER["telefonos"]))
        for bad in [dict(datos_contacto=" "), dict(datos_contacto="á"*201), dict(color_reverso="ocre"),
                    dict(datos_contacto="x\x00"), dict(fondo_transparente="false")]:
            with self.assertRaises(ValueError):
                app.normalize(dict(ORDER, **bad))
        legacy = app.normalize(dict(ORDER, referencia_origen="ABCD", url_qr=CODE))
        self.assertNotIn("fondo_transparente", legacy)

    @unittest.skipUnless(os.environ.get("ARTENOVA_TEST_QR"), "requiere muestras de la web")
    def test_solid(self):
        web = Path(os.environ["ARTENOVA_TEST_QR"])
        for size, key in app.SIZES.items():
            for color, hex_code in app.CONFIG["colores"].items():
                with self.subTest(size=size, color=color):
                    d = dict(ORDER, color=color, tamano=size, datos_contacto="José & Ana\r\n6000-1234\n\n<Panamá>")
                    folder = app.prepare(d, self.out)
                    path = folder/"Pedido.json"
                    data = app.read(path)
                    data.update(estado="pendiente_qr", ppp=round(1800*25.4/app.SHAPES[key]["width"]))
                    app.write(path, data)
                    base = web/(key+hex_code)
                    self.assertEqual(app.reverse(folder, base.with_suffix(".png"), base.with_suffix(".svg"),
                                                 CODE, "https://wa.me/50760000000"), "listo")

    def test_previous_qr(self):
        with self.assertRaisesRegex(ValueError, "URL pública anterior"):
            app.prepare(dict(ORDER, referencia_origen="ABCD"), self.out)
        folder = app.prepare(dict(ORDER, referencia_origen="ABCD", url_qr=CODE), self.out)
        data = app.read(folder/"Pedido.json")
        self.assertEqual(data["referencia_origen"], "ABCD")
        data["estado"] = "pendiente_qr"
        app.write(folder/"Pedido.json", data)
        with self.assertRaisesRegex(ValueError, "referencia guardada"):
            app.reverse(folder, None, None, CODE[:-1]+"2", data["destino"])

    def test_operations(self):
        for species, model in app.CONFIG["modelos"].items():
            elements = [dict(type="text", left=276, top=296, width=270,
                             textRegions=[dict(characters="Documento de Identidad "+species.capitalize())])]
            for k, (x,y,w,h) in model["capas"].items():
                typ = "rect" if k in ("base", "interior", "foto", "miniatura") else "text"
                elements.insert(0, dict(type=typ, left=x, top=y, width=w, height=h, locator_id=k,
                                        opacity=model["opacidad"], fill={"isMediaReplaceable":True}))
            page = dict(dimensions={"width":794,"height":1123}, elements=elements)
            d = app.normalize(dict(ORDER, especie=species, color="verde", fecha="", raza="", sexo=""))
            ops = app.operations(d,page,"retrato","molde")
            self.assertEqual(sum(op["type"] == "replace_text" for op in ops), 6)
            self.assertEqual([op["asset_id"] for op in ops if op.get("asset_id")], ["retrato","retrato","molde"])
            self.assertEqual(next(op["text"] for op in ops if op["locator_id"] == "fecha").strip(), "")
            for e in elements:
                if e.get("locator_id") in ("foto", "miniatura"):
                    e["fill"]["media"] = {"imageBox": {"width": 1200, "height": 800}}
            crops = app.framing(d, page, .82, 0, 1.5)
            self.assertEqual(len(crops), 2)
            for c in crops:
                self.assertAlmostEqual(c["width"]/c["height"], 1.5)
                self.assertAlmostEqual(c["height"], model["capas"][c["locator_id"]][3]*1.5)
                self.assertLess(c["left"], 0)
                self.assertEqual(c["top"], 0)
            elements.append(elements[0])
            with self.assertRaises(ValueError):
                app.operations(d,page,"retrato","molde")

    def test_alignment(self):
        for species in app.CONFIG["modelos"]:
            record = app.normalize(dict(ORDER, especie=species))
            dims = {"width":670, "height":499}
            layers = app.page_model(record, dims)["capas"]
            def label(text, x, y):
                return dict(type="text", textRegions=[dict(characters=text)], left=x, top=y, width=75, height=20)
            elements = [label("NOMBRE:",210,250), label("RAZA:",400,318),
                        label("Documento de Identidad "+species.capitalize(), 200, 150),
                        dict(type="rect", top=440, left=28, height=26, width=26, fill={"media":{"type":"image"}}),
                        dict(type="rect", top=420, left=28, height=29, width=29, fill={})]
            for key in ("nombre","raza","telefonos"):
                x,y,w,h = layers[key]
                elements.append(dict(type="text", left=x, top=y, width=w, height=h, locator_id=key))
            original = dict(dimensions=dims, elements=elements)
            changed = dict(dimensions=dims, elements=[dict(e) for e in reversed(elements)])
            changed["elements"][0]["height"] = 30
            changed["elements"][2]["height"] = 66
            title, breed, phone = app.alignment(record, original, changed)
            self.assertEqual([title["locator_id"],breed["locator_id"],phone["locator_id"]],
                             ["nombre","raza","telefonos"])
            self.assertEqual(title["top"], 177)
            self.assertEqual(title["left"], layers["nombre"][0])
            self.assertEqual(breed["left"], 475)
            self.assertEqual(phone["top"], 438)

    def test_compact(self):
        for species in ("canina", "felina"):
            d = app.normalize(dict(ORDER, especie=species))
            model = app.page_model(d, {"width": 670, "height": 499})
            self.assertAlmostEqual(model["capas"]["base"][2], 670)
            x, y, w, h = app.CONFIG["modelos"][species]["capas"]["base"]
            crop = fixture(d).resize((600,447), box=(x, y, x+w, y+h))
            for size in app.SIZES:
                output = app.render_front(crop, dict(d, tamano=size))
                self.assertEqual(output.width, 1800)
            with self.assertRaisesRegex(ValueError, "300 ppp"):
                app.render_front(crop.resize((518,386)), dict(d, tamano="grande"))

    def test_name(self):
        for species in app.CONFIG["modelos"]:
            self.assertEqual(app.fit_name("Toby Pérez", species), ("Toby Pérez", None))
            name = "María José González Pérez"
            value, size = app.fit_name(name, species)
            self.assertEqual(value.replace("\n", " "), name)
            self.assertEqual(len(value.splitlines()), 2)
            self.assertLessEqual(size, 33)

    def test_no_thumbnail_or_wrong_variant(self):
        sample = fixture(ORDER)
        for bad in (sample.resize((424,600)), fixture(dict(ORDER, especie="felina")), fixture(dict(ORDER, color="rojo"))):
            with self.assertRaises(ValueError):
                app.render_front(bad, ORDER)

    def test_all_models(self):
        holes = {"large":(25.35171,5.59656),"medium":(21.58954,5.39762),"small":(19.05051,5.49792)}
        for species in app.CONFIG["modelos"]:
            for color in app.CONFIG["colores"]:
                d = dict(ORDER, color=color, especie=species, qr=False)
                src = self.out/"A4.png"
                fixture(d).save(src)
                for size, key in app.SIZES.items():
                    with self.subTest(species=species, color=color, size=size):
                        folder = app.prepare(dict(d, tamano=size), self.out)
                        self.assertEqual(app.front(folder,src,LINK,True), "listo")
                        mold = app.SHAPES[key]
                        with Image.open(next(folder.glob("*-Frente.png"))) as im:
                            px = 1800/mold["width"]
                            self.assertEqual(im.size, (1800, round(px*mold["height"])))
                            self.assertAlmostEqual(im.info["dpi"][0], round(px*25.4), delta=.02)
                            self.assertEqual(im.getpixel(tuple(round(c*px) for c in holes[key]))[3],0)
                            self.assertEqual(im.getpixel((0,0))[3],0)
                            self.assertEqual(im.getpixel((900, im.height-5))[:3],tuple(bytes.fromhex(app.CONFIG["colores"][color][1:])))
                        svg = ET.parse(next(folder.glob("*.svg"))).getroot()
                        self.assertEqual(svg.get("width"),str(mold["width"])+"mm")
                        paths = {p.get("id"):p.get("d") for p in svg.findall(".//{*}path")}
                        self.assertEqual(set(paths), {"orificio","contorno"})
                        self.assertTrue(all(p in mold["path"] for p in paths.values()))
                        self.assertFalse(list(folder.glob("*-Reverso*")))
                        self.assertTrue(list(folder.glob("*-Cliente.png")))
                        with self.assertRaises(ValueError):
                            app.front(folder, src, LINK, True)

    @unittest.skipUnless(os.environ.get("ARTENOVA_TEST_QR"), "requiere fixtures locales del módulo QR")
    def test_web(self):
        web = Path(os.environ["ARTENOVA_TEST_QR"])
        for size,key in app.SIZES.items():
            for color in app.CONFIG["colores"]:
                d = dict(ORDER, color=color, tamano=size, fondo_transparente=True)
                folder = app.prepare(d,self.out)
                path = self.out / "test.png"
                fixture(d).save(path)
                with self.assertRaises(ValueError):
                    app.front(folder, path, LINK, False)
                self.assertEqual(app.front(folder, path, LINK, True), "pendiente_qr")
                params = (folder, web/(key+".png"), web/(key+".svg"))
                target = "https://wa.me/50760000000"
                with self.assertRaises(ValueError):
                    app.reverse(*params, CODE, target+"1")
                with self.assertRaises(ValueError):
                    app.reverse(*params, CODE[:-1]+"2", target)
                self.assertEqual(app.reverse(*params, CODE, target), "listo")
                self.assertEqual(app.read(folder/"Pedido.json")["url_qr"],CODE)


if __name__ == "__main__":
    unittest.main()
