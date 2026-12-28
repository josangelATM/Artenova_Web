import type { Prisma } from "@prisma/client";
import type { adminQRCodeInputSchema } from "@artenova/shared";
import { prisma } from "../lib/prisma";
import { createQrToken } from "../lib/qrCodes";

function isTokenConflict(error: unknown) {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && error.code === "P2002"
    && "meta" in error
    && Array.isArray((error as { meta?: { target?: string[] } }).meta?.target)
    && (error as { meta?: { target?: string[] } }).meta?.target?.includes("token");
}

function normalizeText(value?: string | null) {
  const normalized = value?.trim();
  return normalized ? normalized : null;
}

export function sanitizeDestinationConfig(input: ReturnType<typeof adminQRCodeInputSchema.parse>["destinationConfig"]) {
  if ("url" in input) {
    return { url: input.url };
  }
  if ("fullName" in input) {
    return {
      fullName: input.fullName.trim(),
      company: normalizeText(input.company),
      jobTitle: normalizeText(input.jobTitle),
      phone: normalizeText(input.phone),
      email: normalizeText(input.email),
      website: normalizeText(input.website),
      address: normalizeText(input.address),
    };
  }
  return {
    phone: input.phone.trim(),
    message: normalizeText(input.message),
  };
}

export async function createQRCode(input: ReturnType<typeof adminQRCodeInputSchema.parse>, cedulaRef?: string) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const created = await prisma.qRCode.create({
        data: {
          name: input.name.trim(),
          cedulaRef,
          token: createQrToken(),
          type: input.type,
          status: input.status,
          destinationConfig: sanitizeDestinationConfig(input.destinationConfig) as Prisma.InputJsonValue,
          designConfig: input.designConfig as Prisma.InputJsonValue,
        },
      });
      return created;
    } catch (error) {
      if (!isTokenConflict(error) || attempt === 4) throw error;
    }
  }

  throw new Error("No se pudo generar un token QR único.");
}
