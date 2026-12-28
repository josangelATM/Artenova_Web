import { Router, type Response } from "express";
import type { Prisma } from "@prisma/client";
import { adminQRCodeInputSchema, qrCodePreviewSchema, qrCodePlatePreviewSchema, updateQRCodeStatusSchema } from "@artenova/shared";
import { renderQrPlateSvg, renderQrPlatePng } from "../lib/qrPlate";
import { prisma } from "../lib/prisma";
import { buildQrResolvedTarget, buildVCardContent, getQrPublicUrl, renderQrPng, renderQrPreview, renderQrSvg } from "../lib/qrCodes";
import { qrCodePayload } from "../lib/serialize";
import { requireAdmin } from "../middleware/auth";
import { createQRCode, sanitizeDestinationConfig } from "../services/createQRCode";

export const adminQrRouter = Router();
export const qrRouter = Router();

async function findQrOr404(id: string, res: Response) {
  const qrCode = await prisma.qRCode.findUnique({ where: { id } });
  if (!qrCode) {
    res.status(404).json({ message: "QR no encontrado" });
    return null;
  }
  return qrCode;
}

adminQrRouter.use(requireAdmin);

adminQrRouter.get("/", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const status = typeof req.query.status === "string" ? req.query.status : "all";
  const type = typeof req.query.type === "string" ? req.query.type : "all";

  const rows = await prisma.qRCode.findMany({
    where: {
      status: status === "all" ? undefined : status as any,
      type: type === "all" ? undefined : type as any,
      OR: q
        ? [
            { name: { contains: q, mode: "insensitive" } },
            { token: { contains: q, mode: "insensitive" } },
          ]
        : undefined,
    },
    orderBy: { createdAt: "desc" },
  });

  res.json(rows.map(qrCodePayload));
});

adminQrRouter.get("/:id", async (req, res) => {
  const qrCode = await findQrOr404(req.params.id, res);
  if (!qrCode) return;
  res.json(qrCodePayload(qrCode));
});

adminQrRouter.post("/", async (req, res) => {
  const input = adminQRCodeInputSchema.parse(req.body);
  const qrCode = await createQRCode(input);
  res.status(201).json(qrCodePayload(qrCode));
});

adminQrRouter.put("/:id", async (req, res) => {
  const input = adminQRCodeInputSchema.parse(req.body);
  const qrCode = await findQrOr404(req.params.id, res);
  if (!qrCode) return;

  const updated = await prisma.qRCode.update({
    where: { id: req.params.id },
    data: {
      name: input.name.trim(),
      type: input.type,
      status: input.status,
      destinationConfig: sanitizeDestinationConfig(input.destinationConfig) as Prisma.InputJsonValue,
      designConfig: input.designConfig as Prisma.InputJsonValue,
    },
  });

  res.json(qrCodePayload(updated));
});

adminQrRouter.put("/:id/status", async (req, res) => {
  const input = updateQRCodeStatusSchema.parse(req.body);
  const qrCode = await findQrOr404(req.params.id, res);
  if (!qrCode) return;

  const updated = await prisma.qRCode.update({
    where: { id: req.params.id },
    data: { status: input.status as any },
  });

  res.json(qrCodePayload(updated));
});

adminQrRouter.post("/preview", async (req, res) => {
  const input = qrCodePreviewSchema.parse(req.body);
  const preview = await renderQrPreview(input.designConfig);
  const resolvedTarget = buildQrResolvedTarget({
    type: input.type,
    destinationConfig: sanitizeDestinationConfig(input.destinationConfig as any),
  });

  res.json({
    resolvedTarget,
    previewUrl: preview.previewUrl,
    svg: preview.svg,
  });
});

adminQrRouter.post("/:id/plate/preview", async (req, res) => {
  const input = qrCodePlatePreviewSchema.parse(req.body);
  const qrCode = req.params.id === "new" ? null : await findQrOr404(req.params.id, res);
  if (req.params.id !== "new" && !qrCode) return;
  const previewUrl = getQrPublicUrl(qrCode?.token ?? "preview");
  res.json({ svg: renderQrPlateSvg(previewUrl, input.plateConfig), previewUrl });
});

for (const format of ["svg", "png"] as const) {
  adminQrRouter.get(`/:id/plate.${format}`, async (req, res) => {
    const qrCode = await findQrOr404(req.params.id, res);
    if (!qrCode) return;
    const plateConfig = (qrCode.designConfig as { plateConfig?: unknown } | null)?.plateConfig;
    if (!plateConfig) {
      res.status(404).json({ message: "Este QR no tiene una placa configurada" });
      return;
    }
    const publicUrl = getQrPublicUrl(qrCode.token);
    const output = format === "svg" ? renderQrPlateSvg(publicUrl, plateConfig) : await renderQrPlatePng(publicUrl, plateConfig);
    if (req.query.download === "1") res.setHeader("Content-Disposition", `attachment; filename="placa-${qrCode.token}.${format}"`);
    res.type(format === "svg" ? "image/svg+xml" : "image/png").send(output);
  });
}

adminQrRouter.get("/:id/code.svg", async (req, res) => {
  const qrCode = await findQrOr404(req.params.id, res);
  if (!qrCode) return;

  const svg = await renderQrSvg(getQrPublicUrl(qrCode.token), qrCode.designConfig);
  if (req.query.download === "1") {
    res.setHeader("Content-Disposition", `attachment; filename="qr-${qrCode.token}.svg"`);
  }
  res.type("image/svg+xml").send(svg);
});

adminQrRouter.get("/:id/code.png", async (req, res) => {
  const qrCode = await findQrOr404(req.params.id, res);
  if (!qrCode) return;

  const png = await renderQrPng(getQrPublicUrl(qrCode.token), qrCode.designConfig);
  if (req.query.download === "1") {
    res.setHeader("Content-Disposition", `attachment; filename="qr-${qrCode.token}.png"`);
  }
  res.type("image/png").send(png);
});

qrRouter.get("/:token/resolve", async (req, res) => {
  const qrCode = await prisma.qRCode.findUnique({ where: { token: req.params.token } });
  if (!qrCode) {
    res.status(404).json({ message: "QR no encontrado" });
    return;
  }

  if (qrCode.status !== "active") {
    res.status(410).json({ message: "QR inactivo", status: qrCode.status });
    return;
  }

  const updated = await prisma.qRCode.update({
    where: { id: qrCode.id },
    data: {
      scanCount: { increment: 1 },
      lastScannedAt: new Date(),
    },
  });

  const payload = qrCodePayload(updated);
  res.json({
    token: payload.token,
    status: payload.status,
    type: payload.type,
    name: payload.name,
    targetUrl: payload.resolvedTarget ?? null,
    publicUrl: payload.publicUrl,
    vcard: payload.type === "vcard" ? payload.destinationConfig : undefined,
  });
});

qrRouter.get("/:token/contact.vcf", async (req, res) => {
  const qrCode = await prisma.qRCode.findUnique({ where: { token: req.params.token } });
  if (!qrCode || qrCode.status !== "active" || qrCode.type !== "vcard") {
    res.status(404).json({ message: "Contacto no disponible" });
    return;
  }

  const content = buildVCardContent(qrCode.destinationConfig);
  res.setHeader("Content-Disposition", `attachment; filename="${qrCode.token}.vcf"`);
  res.type("text/vcard").send(content);
});
