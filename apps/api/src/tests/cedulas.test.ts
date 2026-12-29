import { once } from "node:events";
import { createHash, randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";

async function canvaFlow(base: string, headers: Record<string, string>, auth: Record<string, string>) {
  const admin = base + "/admin/cedulas/canva";
  const api = base + "/v1/cedulas/canva";
  const post = (path: string, body: object, h = auth) => fetch(path, { method: "POST", headers: h, body: JSON.stringify(body) });
  const native = globalThis.fetch;
  const calls: { path: string; body: string }[] = [];
  const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const path = String(url);
    if (!path.startsWith("https://api.canva.com/rest/v1/")) return native(url, init);
    const body = String(init?.body ?? "");
    calls.push({ path, body });
    if (path.endsWith("/oauth/token")) {
      const refresh = body.includes("grant_type=refresh_token");
      return Response.json({ access_token: "test-access", refresh_token: refresh ? "next" : "first", expires_in: refresh ? 3600 : 5 });
    }
    return Response.json({ job: path.endsWith("/exports")
      ? { id: "job1", status: "in_progress" }
      : { id: "job1", status: "success", urls: ["https://export-download.canva.com/demo.pdf"] } });
  });
  try {
    expect((await post(api + "/inicio", {})).status).toBe(503);
    expect((await post(admin, {}, auth)).status).toBe(401);
    const settings = { clientId: "test-id", secret: "test-secret" };
    expect((await post(admin, settings, headers)).status).toBe(204);
    const stored = await fetch(admin, { headers }).then(r => r.json());
    expect(stored.configurada).toBe(true);
    expect(stored.secret).toBeUndefined();
    const start = await post(api + "/inicio", {}).then(r => r.json());
    const params = new URL(start.url).searchParams;
    expect(params.get("scope")).toBe("design:content:read");
    expect(params.get("redirect_uri")).toBe(stored.retorno);
    const callback = base + "/canva/retorno?code=example&state=";
    expect((await fetch(callback + "wrong")).status).toBe(400);
    const url = callback + params.get("state");
    const pin = (await fetch(url).then(r => r.text())).split("\n").pop();
    expect((await fetch(url)).status).toBe(400);
    const connect = () => post(api + "/conectar", { id: start.id, pin });
    const device = await connect().then(r => r.json());
    expect((await connect()).status).toBe(412);
    const verifier = new URLSearchParams(calls[0]!.body).get("code_verifier")!;
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(params.get("code_challenge"));
    const pc = { ...auth, "X-Artenova-Canva": device.dispositivo };
    const data = { design: "DAHtest0123", formato: "pdf" };
    expect((await post(api + "/exportar", data)).status).toBe(412);
    expect(await post(api + "/exportar", data, pc).then(r => r.json())).toEqual({ job: "job1" });
    expect(calls[1]!.body).toContain("refresh_token=first");
    expect(JSON.parse(calls[2]!.body)).toEqual({ design_id: data.design, format: { type: "pdf" } });
    expect(await post(api + "/exportar", { job: "job1" }, pc).then(r => r.json())).toEqual({ url: "https://export-download.canva.com/demo.pdf" });
    expect((await fetch(admin, { method: "DELETE", headers })).status).toBe(204);
    expect((await post(api + "/exportar", data, pc)).status).toBe(412);
  } finally { mock.mockRestore(); }
}

// Opt-in, disposable local DB only. Never rotate a real access key from the test suite.
it.skipIf(process.env.CEDULAS_TEST_DB !== "1")("issues a revocable key and reuses the same QR across PCs", async () => {
  const db = new URL(process.env.DATABASE_URL!);
  expect(db.hostname).toBe("127.0.0.1");
  expect(db.pathname).toBe("/cedulas_test");
  const { prisma } = await import("../lib/prisma");
  const { createApp } = await import("../app");
  const { signAdminToken } = await import("../middleware/auth");
  expect(await prisma.cedulaAccess.count()).toBe(0);
  expect(await prisma.cedulaCanva.count()).toBe(0);
  vi.stubEnv("CEDULAS_CANVA_KEY", randomBytes(32).toString("base64"));
  const app = createApp().listen(0, "127.0.0.1");
  await once(app, "listening");
  const address = app.address();
  if (!address || typeof address === "string") throw new Error("Puerto local no disponible");
  const base = "http://127.0.0.1:" + address.port + "/api";
  const admin = base + "/admin/cedulas/token";
  const api = base + "/v1/cedulas";
  const cookie = "admin_session=" + signAdminToken({ sub: "test", email: "test@example.invalid" });
  const headers = { cookie, "Content-Type": "application/json" };
  const rotate = async () => {
    const result = await fetch(admin, { method: "POST", headers, body: "{}" });
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toContain("no-store");
    return (await result.json()).token as string;
  };
  const referencia = randomBytes(5).toString("hex").toUpperCase();
  const order = { referencia, nombre: "Prueba", tamano: "medium", telefonos: ["6000-0000"], destino: "https://wa.me/50760000000" };
  try {
    expect((await fetch(admin)).status).toBe(401);
    expect((await fetch(api + "/estado", { headers })).status).toBe(401);
    const token = await rotate();
    const auth = { Authorization: "Bearer " + token, "Content-Type": "application/json" };
    await canvaFlow(base, headers, auth);
    const get = (path: string) => fetch(api + path, { headers: auth });
    const post = (data: object) => fetch(api + "/qrs", { method: "POST", headers: auth, body: JSON.stringify(data) });
    expect((await fetch(admin, { headers }).then(r => r.json())).token).toBeUndefined();
    expect((await fetch(base + "/admin/qrs", { headers: auth })).status).toBe(401);
    expect((await get("/estado")).status).toBe(200);
    expect((await post({ ...order, destino: "https://wa.me/50760000001" })).status).toBe(400);
    expect((await post({ ...order, type: "url" })).status).toBe(400);
    const path = "/qrs/" + referencia;
    expect((await get(path)).status).toBe(404);
    const another = randomBytes(5).toString("hex").toUpperCase();
    try {
      const custom = await post({ ...order, referencia: another, datos_contacto: "José\r\nTía Ana",
        color_reverso: "#123b91", fondo_transparente: true });
      expect(custom.status).toBe(201);
      expect(await custom.json()).toMatchObject({ destino: order.destino,
        placa: { contactText: "José\nTía Ana", backgroundColor: "#123B91", transparentBackground: true } });
    } finally {
      await prisma.qRCode.deleteMany({ where: { cedulaRef: another } });
    }
    const pair = await Promise.all([post(order), post(order)]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 201]);
    const qr = await pair[0].json();
    expect(qr).toEqual(await pair[1].json());
    expect(qr.destino).toBe(order.destino);
    expect(qr.placa.transparentBackground).toBe(false);
    expect(qr.placa.contactText).toBe("6000-0000");
    for (const datos_contacto of ["  ", "a".repeat(201)]) {
      expect((await post({ ...order, datos_contacto })).status).toBe(400);
    }
    expect((await post({ ...order, tamano: "small" })).status).toBe(409);
    expect(await get(path).then(r => r.json())).toEqual(qr);
    expect(await get("/qrs/token-" + qr.url_qr.split("/").pop()).then(r => r.json())).toEqual(qr);
    expect((await get(path + "/plate.svg").then(r => r.text()))).toContain("6000-0000");
    expect((await get(path + "/plate.png")).headers.get("content-type")).toBe("image/png");
    const legacyPath = "/qrs/token-" + qr.url_qr.split("/").pop();
    const edit = { revision: qr.revision, url_qr: qr.url_qr, destino: qr.destino,
      datos_contacto: "Mamá & papá\n6000-1234\n\nPanamá Oeste", color_reverso: "#D73360" };
    const patch = (key: string, body: object) => fetch(api + key + "/placa", {
      method: "PATCH", headers: auth, body: JSON.stringify(body),
    });
    expect((await patch(path, { ...edit, destino: "https://wa.me/50760000001" })).status).toBe(409);
    expect((await patch(path, { ...edit, url_qr: qr.url_qr + "0" })).status).toBe(409);
    expect((await patch(path, { ...edit, tamano: "large" })).status).toBe(400);
    const saved = await patch(path, edit).then(r => r.json());
    expect(saved).toMatchObject({ url_qr: qr.url_qr, destino: qr.destino,
      placa: { contactText: edit.datos_contacto, backgroundColor: "#D73360", transparentBackground: false } });
    expect((await patch(path, edit)).status).toBe(409);
    expect((await get(path + "/plate.png?revision=" + qr.revision)).status).toBe(409);
    const svg = await get(path + "/plate.svg?revision=" + saved.revision).then(r => r.text());
    expect(svg).toContain("Mamá &amp; papá&#10;6000-1234&#10;&#10;Panamá Oeste");
    expect(svg).toContain('data-part="background"');
    const legacy = await prisma.qRCode.update({ where: { cedulaRef: referencia },
      data: { cedulaRef: null, scanCount: 5 } });
    try {
      const updated = await patch(legacyPath, { ...edit, revision: saved.revision, fondo_transparente: true }).then(r => r.json());
      expect(updated.placa.transparentBackground).toBe(true);
      expect((await get(legacyPath + "/plate.svg").then(r => r.text()))).toContain('data-part="border"');
      const original = await prisma.qRCode.findUniqueOrThrow({ where: { id: legacy.id } });
      expect(original).toMatchObject({ token: legacy.token, scanCount: 5, destinationConfig: legacy.destinationConfig });
    } finally {
      await prisma.qRCode.update({ where: { id: legacy.id }, data: { cedulaRef: referencia } });
    }
    const row = await prisma.qRCode.update({ where: { cedulaRef: referencia }, data: { status: "inactive" } });
    expect(row.scanCount).toBe(5);
    expect((await patch(path, edit)).status).toBe(409);
    expect((await get(path + "/plate.png")).status).toBe(409);
    const next = await rotate();
    expect((await get("/estado")).status).toBe(401);
    expect((await fetch(admin, { method: "DELETE", headers })).status).toBe(204);
    expect((await fetch(api + "/estado", { headers: { Authorization: "Bearer " + next } })).status).toBe(401);
  } finally {
    app.close();
    await prisma.qRCode.deleteMany({ where: { cedulaRef: referencia } });
    await prisma.cedulaAccess.deleteMany();
    await prisma.cedulaCanva.deleteMany();
    vi.unstubAllEnvs();
    await prisma.$disconnect();
  }
}, 30000);
