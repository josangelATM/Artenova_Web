"""Producción de cédulas de Artenova a partir de un diseño aprobado."""
import conexiones
import argparse
import base64
from datetime import date, datetime
import hashlib
import io
import json
from pathlib import Path
import re
import sys
import tempfile
import unicodedata
import uuid
import xml.etree.ElementTree as ET

from PIL import Image, ImageChops, ImageDraw, ImageFont, ImageOps
import resvg_py
import zxingcpp

FROZEN = getattr(sys, "frozen", False)
ROOT = Path(sys.executable).resolve().parent.parent if FROZEN else Path(__file__).parent / "skill"
CONFIG = json.loads((ROOT / "modelos.json").read_text("utf-8"))
SIZES = {"pequena": "small", "mediana": "medium", "grande": "large"}
WIDTH = 1800
QR_URL = re.compile(r"https://artenovapty\.com/q/[a-z0-9]{10}")


def molds():
    if FROZEN:
        return json.loads((ROOT / "moldes.json").read_text("utf-8"))
    source = Path(__file__).resolve().parents[2] / "apps/api/src/lib/qrPlateShapes.ts"
    return json.loads(source.read_text("utf-8").split("qrPlateShapes = ", 1)[1].split(" as const;")[0])


SHAPES = molds()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    obj = json.loads(Path(path).read_text("utf-8-sig"))
    require(isinstance(obj, dict), "Se requiere un objeto JSON por mascota.")
    return obj


def write(path, obj):
    data = json.dumps(obj, ensure_ascii=False, indent=2) + "\n"
    tmp = path.with_suffix(".tmp")
    tmp.write_text(data, encoding="utf-8")
    tmp.replace(path)


def slug(value):
    simple = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    result = re.sub("[^a-zA-Z0-9]+", "-", simple).strip("-")[:65]
    require(result, "El nombre no permite construir un nombre de archivo.")
    return result


def phone(value):
    require(isinstance(value, str) and re.fullmatch(r"\+?[\d ()-]+", value, re.ASCII), "Revisar teléfono.")
    digits = re.sub(r"\D", "", value)
    if len(digits) == 8 and not value.startswith("+"):
        return digits[:4] + "-" + digits[4:], "507" + digits
    require((value.startswith("+") or digits.startswith("507")) and 9 <= len(digits) <= 15,
            "Confirmar el prefijo internacional del teléfono.")
    if digits.startswith("507"):
        require(len(digits) == 11, "Confirmar el celular de Panamá.")
    return "+" + digits, digits


def plate_options(data):
    options = {}
    if "datos_contacto" in data:
        value = data["datos_contacto"]
        require(isinstance(value, str), "Datos de contacto debe ser texto.")
        value = value.replace("\r\n", "\n").replace("\r", "\n")
        require(value.strip() and len(value.encode("utf-16-le")) <= 400 and
                not any(unicodedata.category(c) == "Cc" and c != "\n" for c in value),
                "Usa entre 1 y 200 caracteres de contacto, sin controles salvo saltos de línea.")
        options["datos_contacto"] = value
    if "color_reverso" in data:
        color = data["color_reverso"]
        require(isinstance(color, str), "Revisa el color del reverso.")
        color = CONFIG["colores"].get(color.strip().lower(), color.strip().upper())
        require(re.fullmatch("#[A-F0-9]{6}", color), "Usa un color de la placa o #RRGGBB.")
        options["color_reverso"] = color
    if "fondo_transparente" in data:
        require(isinstance(data["fondo_transparente"], bool), "Fondo transparente debe ser true o false.")
        options["fondo_transparente"] = data["fondo_transparente"]
    return options


def normalize(d):
    keys = ("nombre", "especie", "fecha", "raza", "sexo", "telefonos", "color", "tamano", "qr")
    missing = [key for key in keys if key not in d or d[key] is None]
    require(not missing, "Completar juntos: " + ", ".join(missing))
    for key in ("nombre", "especie", "fecha", "raza", "sexo", "color", "tamano", "firma"):
        require(isinstance(d.get(key, ""), str), f"Revisar {key}.")
    result = {k: " ".join(d[k].split()) if isinstance(d[k], str) else d[k] for k in keys}
    name = result["nombre"]
    require(name and len(name) <= 90, "Revisar nombre.")
    words = name.split()
    result["firma"] = d.get("firma", "").strip() or (words[0] + (" " + words[1][0].upper() + "." if len(words) > 1 else ""))
    for key in ("especie", "color", "tamano"):
        result[key] = slug(result[key]).lower()
    require(result["especie"] in CONFIG["modelos"], "Especie canina o felina.")
    require(result["color"] in CONFIG["colores"], "Color no disponible.")
    require(result["tamano"] in SIZES, "Tamaño no disponible.")
    result["sexo"] = result["sexo"].capitalize()
    require(result["sexo"] in ("Hembra", "Macho", ""), "Revisar sexo.")
    if result["fecha"]:
        birth = datetime.strptime(result["fecha"], "%d/%m/%Y").date()
        require(birth <= date.today(), "La fecha es futura.")
        result["fecha"] = birth.strftime("%d/%m/%Y")
    require(isinstance(d["qr"], bool), "QR debe ser true o false.")
    require(isinstance(d["telefonos"], list) and 1 <= len(d["telefonos"]) <= 2, "Indicar uno o dos teléfonos.")
    phones = [phone(v) for v in d["telefonos"]]
    result["telefonos"] = [p[0] for p in phones]
    if result["qr"]:
        result["destino"] = "https://wa.me/" + phones[0][1]
        result.update(plate_options(d))
        if "url_qr" not in d:
            result.setdefault("datos_contacto", "\n".join(result["telefonos"]))
            result.setdefault("color_reverso", CONFIG["colores"][result["color"]])
            result.setdefault("fondo_transparente", False)
            require(result["fondo_transparente"] or result["color_reverso"] != "#FFFFFF",
                    "El fondo y el QR no pueden ser ambos blancos.")
    if "referencia_origen" in d or "url_qr" in d:
        require(isinstance(d.get("referencia_origen"), str)
                and re.fullmatch(r"[A-Za-z0-9_-]{1,80}", d["referencia_origen"]),
                "Indicar referencia anterior o token verificado para la reedición.")
        result["referencia_origen"] = d["referencia_origen"]
        if result["qr"]:
            require(isinstance(d.get("url_qr"), str) and QR_URL.fullmatch(d["url_qr"]),
                    "Para reeditar con QR, verificar y conservar la URL pública anterior.")
            result["url_qr"] = d["url_qr"]
    return result


def raster(svg, width):
    data = resvg_py.svg_to_bytes(svg_string=svg, width=width, dpi=96, skip_system_fonts=True)
    return Image.open(io.BytesIO(data)).convert("RGBA")


def shape_image(shape, color, width):
    x, y, w, h = (shape[k] for k in ("x", "y", "width", "height"))
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{round(width*h/w)}" '
           f'viewBox="{x} {y} {w} {h}" preserveAspectRatio="none">'
           f'<path d="{shape["path"]}" fill-rule="evenodd" fill="{color}"/></svg>')
    return raster(svg, width)


def prepare(d, output):
    record = normalize(d)
    ref = uuid.uuid4().hex[:10].upper()
    folder = output / f'{date.today()}_{slug(record["nombre"])}_{ref}'
    folder.mkdir(exist_ok=False, parents=True)
    record.update(referencia=ref, estado="borrador")
    model = CONFIG["modelos"][record["especie"]]
    if record["color"] != model["color"]:
        base = shape_image(SHAPES["large"], CONFIG["colores"][record["color"]], WIDTH)
        base.resize((WIDTH, round(WIDTH * model["capas"]["base"][3] / model["capas"]["base"][2])),
                    Image.Resampling.LANCZOS).save(folder / "Base-Canva.png")
    write(folder / "Pedido.json", record)
    return folder


def fit_name(name, species):
    # Leave the printed edge and the NOMBRE label clear. Canva's text box extends
    # past the edge of the artwork, so its nominal width isn't the usable width.
    available, initial = (431, 52) if species == "canina" else (348, 41)
    try:
        bold = ImageFont.truetype("arialbd.ttf", 100)
        def units(line):
            return max(.1, bold.getlength(line) / 100)
    except OSError:
        def units(line):
            return .65 * len(line)
    if units(name) * initial <= available:
        return name, None
    words = name.split()
    if len(words) == 1:
        return name, max(17, int(available / units(name)))
    pairs = [(" ".join(words[:i]), " ".join(words[i:])) for i in range(1, len(words))]
    lines = min(pairs, key=lambda p: max(map(units, p)))
    return "\n".join(lines), min(33, max(17, int(available / max(map(units, lines)))))


def page_model(record, dimensions):
    model = CONFIG["modelos"][record["especie"]]
    if dimensions == {"width": 794, "height": 1123}:
        return model
    require(dimensions == {"width": 670, "height": 499}, "Verifica las dimensiones de la plantilla.")
    bx, by, bw, bh = model["capas"]["base"]
    scale = 670 / bw
    padding = (499 - bh * scale) / 2
    return dict(model, capas={
        key: [(x-bx)*scale, (y-by)*scale+padding, w*scale, h*scale]
        for key, (x, y, w, h) in model["capas"].items()
    })


def operations(record, page, photo, base=None):
    """Match using geometry, never historic names or a layer's position in a list."""
    model = page_model(record, page.get("dimensions"))
    elements = page["elements"]
    label = "Documento de Identidad " + record["especie"].capitalize()
    require(any(label in "".join(t["characters"] for t in e.get("textRegions", [])) for e in elements),
            "Verificar que el modelo sea de la especie solicitada.")
    out = []
    for key, (left, top, width, height) in model["capas"].items():
        kind = "rect" if key in ("base", "interior", "foto", "miniatura") else "text"
        found = [e for e in elements if e["type"] == kind and abs(e["left"]-left) < 2 and
                 abs(e["top"]-top) < 2 and abs(e["width"]-width) < 3]
        require(len(found) == 1, "Revisar posición de " + key)
        element = found[0]
        if key == "interior" or (key == "base" and record["color"] == model["color"]):
            continue
        require(not element.get("isLocked"), f"Capa bloqueada: {key}")
        locator = element["locator_id"]
        if kind == "text":
            value = record[key]
            font_size = None
            if key == "nombre":
                value, font_size = fit_name(value, record["especie"])
            elif key == "telefonos":
                value = "\n".join("  " + p for p in value)
            elif key in ("fecha", "raza") or (key == "sexo" and record["especie"] == "felina"):
                value = " " + value if value else ""
            out.append(dict(type="replace_text", locator_id=locator, text=value or "\u00a0"))
            formatting = {}
            if key in ("nombre", "raza"):
                formatting["text_align"] = "start"
            if key == "raza" and record["raza"]:
                available = 165 if record["especie"] == "canina" else 144
                try:
                    units = ImageFont.truetype("arialbd.ttf", 100).getlength(value) / 100
                except OSError:
                    units = .65 * len(value)
                if units * 22 > available:
                    font_size = max(11, int(available / units))
            if font_size:
                formatting["font_size"] = font_size
            if formatting:
                out.append(dict(type="format_text", locator_id=locator, formatting=formatting))
        else:
            asset = base if key == "base" else photo
            require(asset and element["fill"]["isMediaReplaceable"], f"Revisar imagen de {key}.")
            if key == "miniatura":
                require(abs(element["opacity"] - model["opacidad"]) < .01, "Revisar opacidad de la miniatura.")
            out.append(dict(type="update_fill", locator_id=locator, asset_type="image", asset_id=asset, alt_text=key))
    return out


def alignment(record, original, current):
    """Match on the untouched copy, then position by measured text heights."""
    require(original["dimensions"] == current["dimensions"], "Comprueba que sea la misma página.")
    layers = page_model(record, original["dimensions"])["capas"]
    elements = current["elements"]
    def unique(matches, description):
        require(len(matches) == 1, "Comprueba la capa de " + description)
        return matches[0]
    def label(text):
        return unique([e for e in elements if e["type"] == "text" and
                       "".join(t["characters"] for t in e.get("textRegions", [])).strip() == text], text)
    def field(key):
        x, y, w, _ = layers[key]
        anchor = unique([e for e in original["elements"] if e["type"] == "text" and
                         abs(e["left"]-x)<2 and abs(e["top"]-y)<2 and abs(e["width"]-w)<3], key)
        return unique([e for e in elements if e.get("locator_id") == anchor["locator_id"]], key)
    def move(item, left, center_y):
        require(not item.get("isLocked"), "Texto bloqueado en la copia.")
        return dict(type="position_element", locator_id=item["locator_id"],
                    left=left, top=center_y-item["height"]/2)
    def center(item):
        return item["top"]+item["height"]/2
    header = label("Documento de Identidad " + record["especie"].capitalize())
    upper = header["top"] + header["height"]
    lower = label("NOMBRE:")["top"]
    title = field("nombre")
    require(title["height"] < lower-upper, "Reduce el tamaño del nombre y vuelve a alinear.")
    breed = label("RAZA:")
    phone_text = field("telefonos")
    # Only the handset has an image fill. The nearby decorative rect is not the icon.
    icon = unique([e for e in elements if e["type"] == "rect" and 20 < e["width"] < 35 and
                   abs(e["left"]-layers["telefonos"][0]) < 45 and
                   abs(e["top"]-layers["telefonos"][1]) < 45 and
                   (e.get("fill", {}).get("media") or {}).get("type") == "image"], "icono del teléfono")
    return [move(title, layers["nombre"][0], (upper+lower)/2),
            move(field("raza"), breed["left"]+breed["width"], center(breed)),
            move(phone_text, phone_text["left"], center(icon))]


def framing(record, page, x, y, zoom):
    """Express the same focal adjustment relative to the available overflow of both frames."""
    require(0 <= x <= 1 and 0 <= y <= 1 and 1 <= zoom <= 6, "Usar x e y de 0 a 1 y zoom de 1 a 6.")
    model = page_model(record, page.get("dimensions"))
    result = []
    for key in ("foto", "miniatura"):
        left, top, w, h = model["capas"][key]
        matches = [e for e in page["elements"] if e["type"] == "rect" and
                   abs(e["left"]-left) < 2 and abs(e["top"]-top) < 2 and
                   abs(e["width"]-w) < 2 and abs(e["height"]-h) < 2]
        require(len(matches) == 1, f"No se reconoce el marco de {key}.")
        e = matches[0]
        box = e["fill"]["media"]["imageBox"]
        factor = max(e["width"]/box["width"], e["height"]/box["height"]) * zoom
        width, height = box["width"]*factor, box["height"]*factor
        result.append(dict(type="crop_media", locator_id=e["locator_id"], width=width, height=height,
                           top=min(0, e["height"]-height)*y, left=min(0, e["width"]-width)*x, rotation=0))
    return result


def source_image(path, record=None):
    with path.open("rb") as stream:
        is_pdf = stream.read(5) == b"%PDF-"
    if is_pdf:
        import pypdfium2 as pdf
        with pdf.PdfDocument(str(path)) as doc:
            require(len(doc) == 1, "Exportar exclusivamente una página de Canva.")
            page = doc[0]
            ratio = page.get_width()/page.get_height()
            require(min(abs(ratio-794/1123), abs(ratio-670/499)) < .002, "Revisa el formato del PDF.")
            if record:
                # Do not silently accept a flattened or unrelated Canva export.
                text = page.get_textpage().get_text_bounded()
                canon = lambda s: re.sub(r"[\s-]", "", unicodedata.normalize("NFC", s)).casefold()
                for key in ("nombre", "fecha", "raza", "sexo", "firma", "especie"):
                    require(canon(record[key]) in canon(text), f"Comprobar {key} y exportar PDF sin aplanar.")
                digits = re.sub(r"\D", "", text)
                expected = re.sub(r"\D", "", "".join(record[k] for k in ("fecha", "nombre", "raza", "firma"))
                                  + "".join(record["telefonos"]))
                require(all(re.sub(r"\D", "", p) in digits for p in record["telefonos"])
                        and sorted(expected) == sorted(digits), "Revisar teléfonos y fecha en la descarga.")
            img = page.render(scale=3200/page.get_width()).to_pil().convert("RGBA")
    else:
        with Image.open(path) as src:
            require(src.format == "PNG" and not src.is_animated, "Exportar como PNG o PDF para impresión.")
            require(src.width * src.height <= 60000000, "Reducir el tamaño de la descarga a menos de 60 MP.")
            img = src.convert("RGBA")
    require(abs(img.width/img.height - 794/1123) < .002 or compact(img), "Se requiere la placa completa o la hoja A4.")
    return img


def compact(img):
    return abs(img.height - img.width * 499 / 670) <= 1.1


def render_front(src, record):
    shape = SHAPES[SIZES[record["tamano"]]]
    tight = compact(src)
    dims = {"width": 670, "height": 499} if tight else {"width": 794, "height": 1123}
    model = page_model(record, dims)
    x, y, w, h = model["capas"]["interior"]
    bx, by, bw, bh = model["capas"]["base"]
    scale = src.width / dims["width"]
    require(bw*scale*25.4 / shape["width"] >= 300, "Resolución inferior a 300 ppp. Usar el PDF para impresión o un PNG mayor.")
    def point(a, b):
        return src.getpixel((round(a*scale), round(b*scale)))
    # Check the loop at the expected height and the blank page below the tag.
    def colored(px):
        return px[3] > 190 and min(px[:3]) < 185
    require(colored(point(bx+bw*.5, by+22)) and not colored(point(bx+bw*.5, by+72))
            and (tight or not colored(point(400, 855))), "La posición o la plantilla del arte no coincide.")
    color = CONFIG["colores"][record["color"]]
    sample = point(bx+bw*.5, by+22)[:3]
    rgb = tuple(bytes.fromhex(color[1:]))
    require(max(abs(a-b) for a, b in zip(sample, rgb)) < 55, "El color del modelo no coincide con el pedido.")
    front = shape_image(shape, color, WIDTH)
    alpha = front.getchannel("A")
    top = (shape["bodyTop"]-shape["y"])/shape["width"] * WIDTH
    # Keep the Canva artwork's proportions and a margin on all four sides of the solid body.
    factor = min(WIDTH/bw, (front.height-top)/(bh-(y-by)+12))
    aw, ah = round(w*factor), round(h*factor)
    area = ((x+1)*scale, (y+1)*scale, (x+w-1)*scale, (y+h-1)*scale)
    art = src.resize((aw, ah), Image.Resampling.LANCZOS, box=area)
    mask = Image.new("L", (aw*2, ah*2))
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, aw*2-1, ah*2-1), radius=round(aw*.133), fill=255)
    art.putalpha(ImageChops.multiply(art.getchannel("A"), mask.resize((aw, ah), Image.Resampling.LANCZOS)))
    front.alpha_composite(art, ((WIDTH-aw)//2, round((front.height + top - ah)/2)))
    front.putalpha(alpha)
    return front


def svg_front(img, shape):
    buf = io.BytesIO()
    img.save(buf, "PNG")
    payload = base64.b64encode(buf.getvalue()).decode("ascii")
    w, h = shape["width"], shape["height"]
    # The large SVG starts with the hole. The other two start with the outer path.
    paths = re.findall(r"M[^Z]+Z", shape["path"])
    require(len(paths) == 2, "Molde sin dos contornos.")
    def extent(d):
        xs = [float(x) for x in re.findall(r"[MLC] (-?[\d.]+)", d)]
        return max(xs) - min(xs)
    inner, outer = sorted(paths, key=extent)
    return f"""<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
width="{w}mm" height="{h}mm" viewBox="0 0 {w} {h}">
<image id="impresion" x="0" y="0" width="{w}" height="{h}" preserveAspectRatio="none" xlink:href="data:image/png;base64,{payload}"/>
<g id="corte" transform="translate({-shape['x']} {-shape['y']})" fill="none" stroke-width="0.01">
<path id="contorno" d="{outer}" stroke="#ff0000"/>
<path id="orificio" d="{inner}" stroke="#0000ff"/>
</g></svg>"""


def front(folder, source, url, approved):
    d = read(folder / "Pedido.json")
    require(approved and d["estado"] == "borrador", "Revisar aprobación o estado del pedido.")
    require(re.fullmatch(r"https://(?:www\.)?canva\.com/(?:d|design)/[A-Za-z0-9_/-]+", url), "Enlace de Canva inválido.")
    shape = SHAPES[SIZES[d["tamano"]]]
    src = source_image(source, d)
    img = render_front(src, d)
    name = slug(d["nombre"])
    dpi = round(WIDTH*25.4/shape["width"])
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        stage = Path(temp)
        img.save(stage / f"{name}-Frente.png", dpi=(dpi, dpi))
        (stage / f"{name}-Frente.svg").write_text(svg_front(img, shape), encoding="utf-8")
        client = Image.new("RGB", img.size, "white")
        client.paste(img, mask=img.getchannel("A"))
        client.resize((1200, round(img.height*1200/WIDTH)), Image.Resampling.LANCZOS).save(stage / f"{name}-Cliente.png")
        for f in stage.iterdir():
            f.replace(folder/f.name)
    d.update(estado="pendiente_qr" if d["qr"] else "listo", canva=url, ancho_mm=shape["width"],
             alto_mm=shape["height"], ppp=dpi, fuente_px=list(src.size))
    write(folder / "Pedido.json", d)
    return d["estado"]


def verify_qr(img, record, url, shape):
    alpha = img.getchannel("A")
    require(img.getpixel((0, 0))[3] == 0 and alpha.getextrema() == (0, 255),
            "Revisar el área exterior de la placa.")
    fg = record.get("color_texto", "#FFFFFF")
    bg = record["color_reverso"]
    transparent = record["fondo_transparente"]
    if transparent:
        bg = CONFIG["colores"].get(record.get("color"), "#383838" if fg == "#FFFFFF" else "#FFFFFF")
    # Ignore antialiasing along the paths, but check the ink, fill and hole.
    colors = dict((c, n) for n, c in (img.getcolors(65536) or []))
    def coverage(hex_value):
        return colors.get((*bytes.fromhex(hex_value[1:]), 255), 0) / (img.width * img.height)
    require(coverage(fg) > .01, "Revisar el color del QR.")
    if transparent:
        require(sum(n for c, n in colors.items() if c[3] == 255) <=
                colors[(*bytes.fromhex(fg[1:]), 255)] * 1.01, "Se esperaba un fondo transparente.")
    else:
        require(coverage(bg) > .3, "El fondo del reverso no coincide.")
        mask = shape_image(shape, bg, WIDTH).getchannel("A")
        diff = ImageChops.difference(mask, alpha)
        require(sum(diff.histogram()[128:]) < .003 * img.width * img.height, "Revisa el molde o el orificio.")
    shown = Image.new("RGB", img.size, bg)
    shown.paste(img, mask=alpha)
    for candidate in (shown, ImageOps.invert(shown)):
        values = zxingcpp.read_barcodes(candidate, formats=zxingcpp.BarcodeFormat.QRCode)
        if len(values) == 1 and values[0].text == url:
            return
    raise ValueError("No se pudo leer el QR correcto sobre el color de la placa.")


def reverse(folder, png, svg, url, target):
    d = read(folder/"Pedido.json")
    require(d["estado"] == "pendiente_qr" and d["qr"], "El pedido no tiene un QR pendiente.")
    require(QR_URL.fullmatch(url) and target == d["destino"],
            "Verificar URL permanente y destino resuelto de WhatsApp.")
    require(d.get("url_qr", url) == url, "El QR no corresponde a la referencia guardada.")
    shape = SHAPES[SIZES[d["tamano"]]]
    raw = svg.read_text(encoding="utf-8-sig")
    require(len(raw) < 5_000_000 and "<!" not in raw and "<?" not in raw, "SVG inesperado.")
    root = ET.fromstring(raw)
    allowed = {"svg", "g", "title", "defs", "clipPath", "path"}
    for node in root.iter():
        require(node.tag in {"{http://www.w3.org/2000/svg}"+tag for tag in allowed}
                and all(not a.lower().startswith("on") and "href" not in a.lower() and a != "style"
                        for a in node.attrib), "Usar el SVG de placa descargado desde Artenova.")
    require(root.get("width") == f'{shape["width"]}mm' and root.get("height") == f'{shape["height"]}mm'
            and shape["path"] in raw, "El molde QR no coincide.")
    parts = {e.get("data-part"): e.attrib for e in root.iter() if e.get("data-part")}
    require(parts.get("artwork", {}).get("fill", "").upper() == d.get("color_texto", "#FFFFFF"),
            "Revisa el color de impresión.")
    if d["fondo_transparente"]:
        require("border" in parts and "background" not in parts, "Se esperaba transparencia.")
    else:
        require("border" not in parts and parts.get("background", {}).get("fill", "").upper() == d["color_reverso"],
                "Revisa el fondo del reverso.")
    require(parts.get("contacts", {}).get("aria-label") == d["datos_contacto"], "Los datos de contacto no coinciden.")
    with Image.open(png) as src:
        require(src.format == "PNG" and src.size == (WIDTH, round(WIDTH*shape["height"]/shape["width"])), "Resolución QR incorrecta.")
        require(abs(src.info.get("dpi", [0])[0]-d["ppp"]) < 1, "La escala física del reverso es incorrecta.")
        img = src.convert("RGBA")
    for image in (img, raster(raw, WIDTH)):
        verify_qr(image, d, url, shape)
    prefix = slug(d["nombre"]) + "-Reverso"
    (folder / (prefix+".png")).write_bytes(png.read_bytes())
    (folder / (prefix+".svg")).write_text(raw, encoding="utf-8")
    d.update(estado="listo", url_qr=url)
    write(folder / "Pedido.json", d)
    return d["estado"]


def auto_reverse(folder, approved):
    path = folder / "Pedido.json"
    record = read(path)
    require(approved and record["estado"] == "pendiente_qr" and record["qr"],
            "Solo se procesa un QR pendiente después de aprobar la placa y su destino.")
    if not record.get("solo_reverso"):
        normalized = normalize(record)
        require(record["destino"] == normalized["destino"], "Revisa el destino de WhatsApp.")
        record.update(plate_options(normalized))
    else:
        require(record.get("url_qr") and record.get("referencia_origen"), "Falta el QR original.")
    key, result = conexiones.plate(record, SIZES[record["tamano"]])
    return download_reverse(folder, record, key, result)


def plate_values(plate):
    return dict(datos_contacto=plate["contactText"].replace("\r\n", "\n").replace("\r", "\n"),
                color_reverso=plate["backgroundColor"].upper(), fondo_transparente=plate["transparentBackground"])


def download_reverse(folder, record, key, result):
    revision = result["revision"]
    require(re.fullmatch("[0-9a-f]{64}", revision) and record.get("revision", revision) == revision,
            "La placa cambió, vuelve a consultar la referencia.")
    record.update(url_qr=result["url_qr"], referencia_origen=key, revision=revision,
                  color_texto=result["placa"]["foregroundColor"].upper(), **plate_values(result["placa"]))
    write(folder / "Pedido.json", record)
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        png, svg = Path(temp)/"placa.png", Path(temp)/"placa.svg"
        for file in (png, svg):
            file.write_bytes(conexiones.request("/qrs/" + key + "/plate" + file.suffix + "?revision=" + revision))
        return reverse(folder, png, svg, result["url_qr"], record["destino"])


def edit_reverse(key, data, output, approval=None, reprint=False):
    identity = {"url_qr", "destino"}
    require(identity <= data.keys() <= identity | {"datos_contacto", "color_reverso", "fondo_transparente"},
            "Indica URL y destino. Solo se permite editar los datos de contacto, el color y la transparencia.")
    changes = plate_options(data)
    require(bool(changes) != reprint and not (approval and reprint), "Para reimprimir omite los cambios.")
    result = conexiones.lookup(key)
    require(QR_URL.fullmatch(result["url_qr"]) and all(result[k] == data[k] for k in identity)
            and (key == result["referencia"] or key == "token-" + result["url_qr"].split("/")[-1]),
            "Confirma referencia, enlace y destino originales.")
    size = result["placa"]["size"]
    before = plate_values(result["placa"])
    after = {**before, **changes}
    if not reprint:
        require(after["fondo_transparente"] or after["color_reverso"] != result["placa"]["foregroundColor"].upper(),
                "Elige un fondo distinto al color de impresión.")
        require(before != after, "El reverso ya coincide. Usa la reimpresión sin cambios.")
        preview = dict(referencia=key, url_qr=data["url_qr"], destino=data["destino"], tamano=size,
                       revision=result["revision"], anterior=before, propuesto=after)
        code = hashlib.sha256(json.dumps(preview, sort_keys=True).encode()).hexdigest()
        if not approval:
            return dict(preview, codigo=code)
        require(approval == code, "Datos o revisión distintos. Revisa y aprueba de nuevo.")
    shape = SHAPES[size]
    ref = uuid.uuid4().hex[:10].upper()
    folder = output / f"{date.today()}_Reverso_{key}_{ref}"
    folder.mkdir(exist_ok=False, parents=True)
    if not reprint:
        result = conexiones.edit_plate(key, result, changes)
        require(all(result[k] == data[k] for k in identity) and result["placa"]["size"] == size
                and plate_values(result["placa"]) == after, "Vuelve a consultar el reverso guardado.")
    record = dict(nombre="Placa-"+key, estado="pendiente_qr", qr=True, solo_reverso=True,
                  tamano=next(k for k, v in SIZES.items() if v == size), referencia=ref, destino=data["destino"],
                  ancho_mm=shape["width"], alto_mm=shape["height"], ppp=round(WIDTH*25.4/shape["width"]))
    download_reverse(folder, record, key, result)
    return dict(carpeta=str(folder), estado="listo", url_qr=data["url_qr"])


def photo(folder, design):
    record = read(folder / "Pedido.json")
    require(record.get("canva_id") == design and re.fullmatch(r"D[A-Za-z0-9_-]+", design),
            "El ID de Canva no coincide con el pedido.")
    raw = conexiones.canva_download(sys.stdin.readline(16384).strip())
    require(raw.startswith(b"\x89PNG"), "Se requiere el PNG de edición de Canva.")
    path = folder / (slug(record["nombre"]) + "-Foto.png")
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        tmp = Path(temp) / "foto.png"
        tmp.write_bytes(raw)
        img = source_image(tmp)
        require(compact(img) and img.width >= 600, "Usar la imagen original de la última edición horizontal.")
        render_front(img, record)
        tmp.replace(path)
    return path


def exported_front(folder, canva, approved):
    require(approved and read(folder/"Pedido.json")["estado"] == "borrador",
            "Confirma la aprobación de este borrador antes de descargar.")
    with tempfile.TemporaryDirectory(dir=folder) as temp:
        source = Path(temp)/"exportacion"
        source.write_bytes(conexiones.canva_download(sys.stdin.readline(16384).strip()))
        return front(folder, source, canva, approved)


def main():
    cmd = argparse.ArgumentParser(description="Cédulas de mascotas de Artenova")
    sub = cmd.add_subparsers(required=True, dest="cmd")
    p = sub.add_parser("preparar")
    p.add_argument("entrada", type=Path)
    p.add_argument("--salida", type=Path, default=Path.home() / "Artenova-Cedulas")
    p = sub.add_parser("operaciones")
    p.add_argument("carpeta", type=Path)
    p.add_argument("pagina", type=Path)
    p.add_argument("--foto", required=True)
    p.add_argument("--base")
    p = sub.add_parser("alinear")
    p.add_argument("carpeta", type=Path)
    p.add_argument("pagina", type=Path)
    p.add_argument("actual", type=Path)
    p = sub.add_parser("encuadre")
    p.add_argument("carpeta", type=Path)
    p.add_argument("pagina", type=Path)
    p.add_argument("--x", type=float, default=.5)
    p.add_argument("--y", type=float, default=.5)
    p.add_argument("--zoom", type=float, default=1)
    p = sub.add_parser("frente")
    p.add_argument("carpeta", type=Path)
    p.add_argument("archivo", type=Path)
    p.add_argument("--canva", required=True)
    p.add_argument("--aprobado", action="store_true")
    p = sub.add_parser("reverso")
    p.add_argument("carpeta", type=Path)
    p.add_argument("--png", required=True, type=Path)
    p.add_argument("--svg", required=True, type=Path)
    p.add_argument("--url", required=True)
    p.add_argument("--destino", required=True)
    sub.add_parser("diagnostico")
    p = sub.add_parser("foto")
    p.add_argument("carpeta", type=Path)
    p.add_argument("--diseno", required=True)
    sub.add_parser("configurar")
    sub.add_parser("estado")
    p = sub.add_parser("consultar")
    p.add_argument("referencia")
    p = sub.add_parser("editar-reverso")
    p.add_argument("referencia")
    p.add_argument("entrada", type=Path)
    p.add_argument("--salida", type=Path, default=Path.home() / "Artenova-Cedulas")
    mode = p.add_mutually_exclusive_group()
    mode.add_argument("--aprobar")
    mode.add_argument("--reimprimir", action="store_true")
    p = sub.add_parser("placa")
    p.add_argument("carpeta", type=Path)
    p.add_argument("--aprobado", action="store_true")
    p = sub.add_parser("exportar")
    p.add_argument("carpeta", type=Path)
    p.add_argument("--canva", required=True)
    p.add_argument("--aprobado", action="store_true")
    args = cmd.parse_args()
    if args.cmd == "foto":
        print(photo(args.carpeta, args.diseno))
    elif args.cmd == "configurar":
        print(conexiones.configure())
    elif args.cmd == "estado":
        print(conexiones.check())
    elif args.cmd == "consultar":
        print(json.dumps(conexiones.lookup(args.referencia)))
    elif args.cmd == "editar-reverso":
        print(json.dumps(edit_reverse(args.referencia, read(args.entrada), args.salida, args.aprobar, args.reimprimir)))
    elif args.cmd == "placa":
        print(auto_reverse(args.carpeta, args.aprobado))
    elif args.cmd == "exportar":
        print(exported_front(args.carpeta, args.canva, args.aprobado))
    elif args.cmd == "preparar":
        print(prepare(read(args.entrada), args.salida))
    elif args.cmd == "operaciones":
        ops = operations(read(args.carpeta/"Pedido.json"), read(args.pagina), args.foto, args.base)
        print(json.dumps(ops, ensure_ascii=True))
    elif args.cmd == "alinear":
        print(json.dumps(alignment(read(args.carpeta/"Pedido.json"), read(args.pagina), read(args.actual))))
    elif args.cmd == "encuadre":
        ops = framing(read(args.carpeta/"Pedido.json"), read(args.pagina), args.x, args.y, args.zoom)
        print(json.dumps(ops, ensure_ascii=True))
    elif args.cmd == "frente":
        print(front(args.carpeta, args.archivo, args.canva, args.aprobado))
    elif args.cmd == "reverso":
        print(reverse(args.carpeta, args.png, args.svg, args.url, args.destino))
    else:
        import pypdfium2
        require(len(SHAPES) == 3 and len(CONFIG["modelos"]) == 2, "Revisar modelos")
        for shape in SHAPES.values():
            require(shape_image(shape, "#ffffff", 180).width == 180, "Revisar SVG")
        require(not zxingcpp.read_barcodes(Image.new("RGB", (100, 100), "white")), "Revisar lector QR")
        print("OK - 3 moldes, 2 modelos, 5 colores, PDF, PNG, SVG y QR")


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Error:", error, file=sys.stderr)
        sys.exit(1)
