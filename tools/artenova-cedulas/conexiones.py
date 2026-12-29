"""API de placas y descarga de exportaciones temporales de Canva."""
import ctypes
from ctypes import wintypes
import getpass
import json
import os
from pathlib import Path
import re
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

API = "https://artenovapty.com/api/v1/cedulas"
TOKEN = re.compile(r"art_[A-Za-z0-9_-]{43}")
REF = re.compile(r"(?:[A-F0-9]{10}|token-[a-z0-9]{10})")
MESSAGE = "Si estoy perdido por favor escanear el código o llamar a:"


class Blob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.c_void_p)]


def dpapi(raw, encrypt):
    if os.name != "nt":
        raise ValueError("Se requiere el perfil de Windows del operador.")
    buf = ctypes.create_string_buffer(raw)
    source = Blob(len(raw), ctypes.addressof(buf))
    result = Blob()
    crypt = ctypes.windll.crypt32
    fn = crypt.CryptProtectData if encrypt else crypt.CryptUnprotectData
    fn.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                   ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    if not fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(result)):
        raise ValueError("No se pudo proteger o leer el token. Ejecuta configurar en tu perfil.")
    try:
        return ctypes.string_at(result.data, result.size)
    finally:
        ctypes.windll.kernel32.LocalFree(ctypes.c_void_p(result.data))


def key_file():
    return Path(os.environ["LOCALAPPDATA"]) / "Artenova" / "Cedulas" / "acceso.dpapi"


def access_key():
    path = key_file()
    if not path.exists():
        raise ValueError("Falta el token de Artenova. Ejecuta Cedulas.exe configurar en tu PC.")
    return dpapi(path.read_bytes(), False).decode("ascii")


def configure():
    if not sys.stdin.isatty():
        raise ValueError("Configura el token en una terminal local interactiva.")
    token = getpass.getpass("Token de cédulas de Artenova (oculto, Enter para omitir): ").strip()
    if not token:
        return "Se omitió la configuración del token."
    check(token)
    path = key_file()
    path.parent.mkdir(exist_ok=True, parents=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(dpapi(token.encode("ascii"), True))
    tmp.replace(path)
    return "Acceso a Artenova verificado y protegido en este perfil."


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def receive(req, mime, limit):
    # Never forward authorization or signed URLs through redirects.
    try:
        with build_opener(NoRedirect).open(req, timeout=35) as response:
            if response.headers.get_content_type() not in mime:
                raise ValueError("Formato de respuesta inesperado. Revisa la integración.")
            data = response.read(limit + 1)
            if not data or len(data) > limit:
                raise ValueError("Descarga vacía o demasiado grande.")
            return data
    except HTTPError as error:
        error.close()
        messages = {400: "Revisa los datos aprobados.", 401: "Revisa el token o la autorización.",
                    403: "Acceso denegado o enlace vencido.", 404: "Registro o servicio no encontrado.",
                    409: "Referencia en conflicto o QR inactivo.", 429: "Espera antes de reintentar."}
        raise ValueError(f"HTTP {error.code}. " + messages.get(error.code, "No se pudo completar la solicitud.")) from None
    except (URLError, OSError, TimeoutError):
        raise ValueError("Conexión interrumpida. Reanuda el mismo pedido con su referencia.") from None


def request(route, data=None, token=None, *, method=None):
    token = token if token is not None else access_key()
    if not TOKEN.fullmatch(token):
        raise ValueError("Formato del token de cédulas inválido.")
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json",
               "User-Agent": "Artenova-Cedulas/2.2 (Windows; +https://artenovapty.com)"}
    body = json.dumps(data).encode() if data is not None else None
    req = Request(API + route, data=body, headers=headers, method=method)
    path = route.split("?", 1)[0]
    if path.endswith((".png", ".svg")):
        return receive(req, {"image/png" if path.endswith(".png") else "image/svg+xml"}, 5_000_000)
    return json.loads(receive(req, {"application/json"}, 100_000))


def check(token=None):
    if request("/estado", token=token) != {"ok": True, "version": 1}:
        raise ValueError("Versión de la API incorrecta.")
    return "API de Artenova disponible. Token válido."


def lookup(key):
    if not REF.fullmatch(key):
        raise ValueError("Referencia de cédula inválida.")
    return request("/qrs/" + key)


def plate(record, size):
    key = record["referencia"]
    if "referencia_origen" in record or "url_qr" in record:
        # Reprints cannot create a second QR, even when no local order folder exists.
        key = record.get("referencia_origen", key)
        if not re.fullmatch(r"[0-9A-F]{10}", key) or key == record["url_qr"].rsplit("/", 1)[1]:
            key = "token-" + record["url_qr"].rsplit("/", 1)[1]
        result = lookup(key)
    else:
        body = {k: record[k] for k in ("referencia", "nombre", "telefonos", "destino")}
        result = request("/qrs", dict(body, tamano=size, datos_contacto=record["datos_contacto"],
                                     color_reverso=record["color_reverso"], fondo_transparente=record["fondo_transparente"]))
    config = result["placa"]
    if (not REF.fullmatch(key) or (not key.startswith("token-") and result["referencia"] != key)
            or result["destino"] != record["destino"] or config["size"] != size
            or ("datos_contacto" in record and record["datos_contacto"] != config["contactText"].replace("\r\n", "\n").replace("\r", "\n"))
            or ("color_reverso" in record and record["color_reverso"] != config["backgroundColor"].upper())
            or ("fondo_transparente" in record and record["fondo_transparente"] != config["transparentBackground"])
            or ("url_qr" not in record and (config["message"] != MESSAGE or config["foregroundColor"].upper() != "#FFFFFF"))
            or not re.fullmatch(r"https://artenovapty\.com/q/[a-z0-9]{10}", result["url_qr"])
            or record.get("url_qr", result["url_qr"]) != result["url_qr"]):
        raise ValueError("La placa registrada no coincide con los datos aprobados. Revisar la referencia.")
    return key, result


def edit_plate(key, original, changes):
    if not REF.fullmatch(key) or not changes or not changes.keys() <= {"datos_contacto", "color_reverso", "fondo_transparente"}:
        raise ValueError("Revisa los cambios del reverso.")
    body = {k: original[k] for k in ("url_qr", "destino", "revision")}
    return request("/qrs/" + key + "/placa", {**body, **changes}, method="PATCH")


def canva_download(url):
    parts = urlsplit(url)
    if (parts.scheme != "https" or parts.netloc not in {"export-download.canva.com", "export.canva.com"}
            or parts.fragment or any(c.isspace() for c in url)):
        raise ValueError("Usa el enlace de exportación HTTPS devuelto por Canva.")
    raw = receive(Request(url), {"application/pdf", "image/png", "application/octet-stream"}, 80_000_000)
    if not raw.startswith((b"%PDF-", b"\x89PNG\r\n\x1a\n")):
        raise ValueError("Canva no devolvió un PDF o PNG.")
    return raw
