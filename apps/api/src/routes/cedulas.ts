import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Router, type Response } from "express";
import type { QRCode } from "@prisma/client";
import { z } from "zod";
import { adminQRCodeInputSchema } from "@artenova/shared";
import { prisma } from "../lib/prisma";
import { buildWhatsAppUrl } from "../lib/qrCodes";
import { renderQrPlatePng, renderQrPlateSvg } from "../lib/qrPlate";
import { qrCodePayload } from "../lib/serialize";
import { requireAdmin } from "../middleware/auth";
import { createQRCode } from "../services/createQRCode";
import { canvaAdmin, canvaDevice } from "./cedulaCanva";

export const adminCedulasRouter = Router();
export const cedulasRouter = Router();
const singleton = { id: 1 };
const digest = (token: string) => createHash("sha256").update(token).digest();

for (const router of [adminCedulasRouter, cedulasRouter]) {
  router.use((_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
}

adminCedulasRouter.use(requireAdmin);
adminCedulasRouter.use("/canva", canvaAdmin);
adminCedulasRouter.get("/token", async (_req, res) => {
  const access = await prisma.cedulaAccess.findUnique({ where: singleton, select: { updatedAt: true } });
  res.json({ activo: !!access, actualizado: access?.updatedAt ?? null });
});

adminCedulasRouter.post("/token", async (req, res) => {
  if (!req.is("application/json")) return res.sendStatus(415);
  const token = "art_" + randomBytes(32).toString("base64url");
  const data = { digest: digest(token).toString("hex") };
  const access = await prisma.cedulaAccess.upsert({
    where: singleton, create: { ...singleton, ...data }, update: data,
  });
  res.json({ token, activo: true, actualizado: access.updatedAt });
});

adminCedulasRouter.delete("/token", async (_req, res) => {
  await prisma.cedulaAccess.deleteMany({ where: singleton });
  res.sendStatus(204);
});

cedulasRouter.use(async (req, res, next) => {
  const token = /^Bearer (art_[A-Za-z0-9_-]{43})$/.exec(req.get("Authorization") ?? "")?.[1];
  const access = token && await prisma.cedulaAccess.findUnique({ where: singleton });
  if (!access || !token || !timingSafeEqual(digest(token), Buffer.from(access.digest, "hex"))) {
    return res.status(401).json({ message: "Token de cédulas ausente o inválido." });
  }
  next();
});

cedulasRouter.get("/estado", (_req, res) => res.json({ ok: true, version: 1 }));
cedulasRouter.use("/canva", canvaDevice);

const reference = z.string().regex(/^[A-F0-9]{10}$/);
const lookup = z.union([reference, z.string().regex(/^token-[a-z0-9]{10}$/)]);
const phone = z.string().regex(/^(?:[0-9]{4}-[0-9]{4}|\+(?:507[0-9]{8}|(?!507)[1-9][0-9]{8,14}))$/);
const orderSchema = z.strictObject({
  referencia: reference,
  nombre: z.string().trim().min(1).max(90).regex(/^[^\p{Cc}]+$/u),
  telefonos: z.array(phone).min(1).max(2),
  tamano: z.enum(["small", "medium", "large"]),
  destino: z.string().max(40),
}).refine(({ telefonos, destino }) => destino === buildWhatsAppUrl({
  phone: telefonos[0]!.startsWith("+") ? telefonos[0]! : "507" + telefonos[0],
}), { message: "El destino debe coincidir con el primer teléfono.", path: ["destino"] });

async function findPlate(key: string) {
  // An exact public token also permits reprinting plates predating the integration.
  const where = key.startsWith("token-") ? { token: key.slice(6) } : { cedulaRef: key };
  return prisma.qRCode.findUnique({ where });
}

function plateData(row: QRCode | null, res: Response) {
  const qr = row?.type === "whatsapp" ? qrCodePayload(row) : null;
  const plate = qr?.designConfig.plateConfig;
  if (!qr || !plate) {
    res.status(404).json({ message: "Placa no encontrada." });
    return;
  }
  if (qr.status !== "active") {
    res.status(409).json({ message: "El QR está inactivo." });
    return;
  }
  return { referencia: qr.cedulaRef, url_qr: qr.publicUrl, destino: qr.resolvedTarget, placa: plate };
}

cedulasRouter.post("/qrs", async (req, res) => {
  const order = orderSchema.parse(req.body);
  const input = adminQRCodeInputSchema.parse({
    name: "Cédula " + order.nombre + " · " + order.referencia,
    type: "whatsapp", status: "active",
    destinationConfig: { phone: order.destino.slice("https://wa.me/".length) },
    designConfig: { plateConfig: {
      message: "Si estoy perdido por favor escanear el código o llamar a:",
      contactText: order.telefonos.join("\n"), size: order.tamano,
      foregroundColor: "#FFFFFF", transparentBackground: true,
    } },
  });
  let row = await findPlate(order.referencia);
  let created = false;
  if (!row) {
    try {
      row = await createQRCode(input, order.referencia);
      created = true;
    } catch (error) {
      // Two computers may have sent the same approved order concurrently.
      if ((error as { code?: string })?.code !== "P2002") throw error;
      row = await findPlate(order.referencia);
      if (!row) throw error;
    }
  }
  if (row.name !== input.name || row.type !== input.type || row.status !== "active"
      || !isDeepStrictEqual(row.destinationConfig, input.destinationConfig)
      || !isDeepStrictEqual(row.designConfig, input.designConfig)) {
    return res.status(409).json({ message: "La referencia ya existe con datos diferentes o está inactiva." });
  }
  res.status(created ? 201 : 200).json(plateData(row, res));
});

cedulasRouter.get("/qrs/:referencia", async (req, res) => {
  const data = plateData(await findPlate(lookup.parse(req.params.referencia)), res);
  if (data) res.json(data);
});

for (const format of ["svg", "png"] as const) {
  cedulasRouter.get("/qrs/:referencia/plate." + format, async (req, res) => {
    const data = plateData(await findPlate(lookup.parse(req.params.referencia)), res);
    if (!data) return;
    const file = format === "svg" ? renderQrPlateSvg(data.url_qr, data.placa)
      : await renderQrPlatePng(data.url_qr, data.placa);
    res.type(format === "svg" ? "image/svg+xml" : "image/png").send(file);
  });
}
