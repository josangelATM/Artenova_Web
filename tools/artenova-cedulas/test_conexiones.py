import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import conexiones as net
import exportador as app
from test_exportador import ORDER, LINK, CODE, fixture


class Connections(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name)
        self.folder = app.prepare(ORDER, self.path)
        self.record = app.read(self.folder / "Pedido.json")

    @unittest.skipUnless(os.name == "nt", "DPAPI requiere Windows")
    def test_protected_storage(self):
        key = "art_" + "z" * 43
        with patch.dict(os.environ, LOCALAPPDATA=str(self.path)), patch("conexiones.check"), \
                patch("sys.stdin.isatty", return_value=True), patch("getpass.getpass", return_value=key):
            net.configure()
            self.assertNotIn(key.encode(), net.key_file().read_bytes())
            self.assertEqual(net.access_key(), key)
            with patch("conexiones.check", side_effect=ValueError), self.assertRaises(ValueError):
                net.configure()
            self.assertEqual(net.access_key(), key)

    def test_authorization(self):
        with patch("conexiones.request") as call:
            with self.assertRaises(ValueError):
                app.auto_reverse(self.folder, False)
            with self.assertRaises(ValueError):
                app.auto_reverse(self.folder, True)
            call.assert_not_called()
        with patch("conexiones.receive", return_value=b'{"ok":true,"version":1}') as receive:
            token = "art_" + "z"*43
            net.check(token)
            req = receive.call_args.args[0]
            self.assertEqual(req.get_header("Authorization"), "Bearer " + token)
            self.assertTrue(req.get_header("User-agent").startswith("Artenova-Cedulas/"))
            self.assertNotIn(token, req.full_url)
        for code in (401, 403, 409, 429, 500):
            with patch("conexiones.build_opener") as opener:
                opener.return_value.open.side_effect = HTTPError("sensitive", code, "", {}, None)
                with self.assertRaisesRegex(ValueError, str(code)):
                    net.check(token)

    def test_export(self):
        for link in ("http://export-download.canva.com/a", "https://example.com",
                     "https://export-download.canva.com@attacker.example/export"):
            with self.assertRaises(ValueError):
                net.canva_download(link)
        url = "https://export-download.canva.com/export.png?test=temporary"
        data = io.BytesIO()
        fixture(ORDER).save(data, format="PNG")
        with patch("sys.stdin", io.StringIO(url)), patch("conexiones.receive", return_value=data.getvalue()) as get:
            self.assertEqual(app.exported_front(self.folder, LINK, True), "pendiente_qr")
            self.assertIsNone(get.call_args.args[0].get_header("Authorization"))
        self.assertNotIn("temporary", (self.folder / "Pedido.json").read_text("utf-8"))

    @unittest.skipUnless(os.environ.get("ARTENOVA_TEST_QR"), "requiere placas de muestra")
    def test_resume(self):
        web = Path(os.environ["ARTENOVA_TEST_QR"])
        path = self.path / "example.png"
        fixture(ORDER).save(path)
        app.write(self.folder/"Pedido.json", dict(self.record, fondo_transparente=True))
        app.front(self.folder, path, LINK, True)
        ref = self.record["referencia"]
        result = dict(revision="a"*64, referencia=ref, url_qr=CODE, destino=self.record["destino"],
                      placa=dict(size="medium", contactText="\n".join(ORDER["telefonos"]),
                                 transparentBackground=True, backgroundColor="#123B91", message=net.MESSAGE, foregroundColor="#FFFFFF"))
        with patch("conexiones.request", side_effect=[result, TimeoutError()]) as call:
            with self.assertRaises(TimeoutError):
                app.auto_reverse(self.folder, True)
            self.assertEqual(call.call_args_list[0].args[0], "/qrs")
        self.assertEqual(app.read(self.folder/"Pedido.json")["estado"], "pendiente_qr")
        with patch("conexiones.request", return_value=dict(result, destino="https://wa.me/123")):
            with self.assertRaises(ValueError):
                app.auto_reverse(self.folder, True)
        with patch("conexiones.request", side_effect=[result, (web/"medium.png").read_bytes(),
                                                     (web/"medium.svg").read_bytes()]) as call:
            self.assertEqual(app.auto_reverse(self.folder, True), "listo")
            self.assertEqual(call.call_args_list[0].args, ("/qrs/" + ref,))
            self.assertTrue(all(len(c.args) == 1 for c in call.call_args_list))

    def test_edit(self):
        key = "token-demo000001"
        identity = dict(url_qr=CODE, destino=self.record["destino"])
        data = dict(identity, datos_contacto="José\r\n6000-1234", color_reverso="verde")
        result = dict(identity, revision="a"*64, referencia=None,
                      placa=dict(size="medium", contactText="Ana", transparentBackground=False,
                                 backgroundColor="#123B91", foregroundColor="#FFFFFF"))
        with patch("conexiones.request", return_value=result) as call, patch("exportador.download_reverse"):
            preview = app.edit_reverse(key, data, self.path)
            self.assertEqual(preview["propuesto"]["datos_contacto"], "José\n6000-1234")
            for bad in [dict(data, destino="bad"),dict(data, tamano="small"),dict(data, datos_contacto="Otro")]:
                with self.assertRaises(ValueError):
                    app.edit_reverse(key, bad, self.path, preview["codigo"])
            app.edit_reverse(key, identity, self.path, reprint=True)
            self.assertTrue(all(len(c.args) == 1 for c in call.call_args_list))
            saved = dict(result, placa=dict(result["placa"], contactText="José\n6000-1234", backgroundColor="#369B40"))
            call.side_effect = [result, saved]
            app.edit_reverse(key, data, self.path, preview["codigo"])
            self.assertEqual(call.call_args.kwargs["method"], "PATCH")
            self.assertNotIn("fondo_transparente", call.call_args.args[1])
