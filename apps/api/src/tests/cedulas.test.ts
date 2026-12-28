import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { expect, it } from "vitest";

// Opt-in, disposable local DB only. Never rotate a real access key from the test suite.
it.skipIf(process.env.CEDULAS_TEST_DB !== "1")("issues a revocable key and reuses the same QR across PCs", async () => {
  const db = new URL(process.env.DATABASE_URL!);
  expect(db.hostname).toBe("127.0.0.1");
  expect(db.pathname).toBe("/cedulas_test");
  const { prisma } = await import("../lib/prisma");
  const { createApp } = await import("../app");
  const { signAdminToken } = await import("../middleware/auth");
  expect(await prisma.cedulaAccess.count()).toBe(0);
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
    const get = (path: string) => fetch(api + path, { headers: auth });
    const post = (data: object) => fetch(api + "/qrs", { method: "POST", headers: auth, body: JSON.stringify(data) });
    expect((await fetch(admin, { headers }).then(r => r.json())).token).toBeUndefined();
    expect((await fetch(base + "/admin/qrs", { headers: auth })).status).toBe(401);
    expect((await get("/estado")).status).toBe(200);
    expect((await post({ ...order, destino: "https://wa.me/50760000001" })).status).toBe(400);
    expect((await post({ ...order, type: "url" })).status).toBe(400);
    const path = "/qrs/" + referencia;
    expect((await get(path)).status).toBe(404);
    const pair = await Promise.all([post(order), post(order)]);
    expect(pair.map(r => r.status).sort()).toEqual([200, 201]);
    const qr = await pair[0].json();
    expect(qr).toEqual(await pair[1].json());
    expect(qr.destino).toBe(order.destino);
    expect((await post({ ...order, tamano: "small" })).status).toBe(409);
    expect(await get(path).then(r => r.json())).toEqual(qr);
    expect(await get("/qrs/token-" + qr.url_qr.split("/").pop()).then(r => r.json())).toEqual(qr);
    expect((await get(path + "/plate.svg").then(r => r.text()))).toContain("6000-0000");
    expect((await get(path + "/plate.png")).headers.get("content-type")).toBe("image/png");
    const row = await prisma.qRCode.update({ where: { cedulaRef: referencia }, data: { status: "inactive" } });
    expect(row.scanCount).toBe(0);
    expect((await get(path + "/plate.png")).status).toBe(409);
    const next = await rotate();
    expect((await get("/estado")).status).toBe(401);
    expect((await fetch(admin, { method: "DELETE", headers })).status).toBe(204);
    expect((await fetch(api + "/estado", { headers: { Authorization: "Bearer " + next } })).status).toBe(401);
  } finally {
    app.close();
    await prisma.qRCode.deleteMany({ where: { cedulaRef: referencia } });
    await prisma.cedulaAccess.deleteMany();
    await prisma.$disconnect();
  }
}, 30000);
