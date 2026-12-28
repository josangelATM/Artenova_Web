import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma";

export const canvaAdmin = Router();
export const canvaDevice = Router();
const redirect = "https://artenovapty.com/api/canva/retorno";
const base = "https://api.canva.com/rest/v1";
const random = () => randomBytes(32).toString("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("base64url");
const config = z.strictObject({
  clientId: z.string().trim().regex(/^[A-Za-z0-9_-]{5,128}$/),
  secret: z.string().trim().regex(/^[!-~]{8,512}$/),
});
const tokens = z.object({ access_token: z.string().min(1), refresh_token: z.string().min(1), expires_in: z.number().positive() });
const session = tokens.extend({ expires: z.number() });
type Client = z.infer<typeof config>;
type Session = z.infer<typeof session>;

function key() {
  const value = Buffer.from(process.env.CEDULAS_CANVA_KEY ?? "", "base64");
  if (value.length !== 32) throw new Error("Falta la clave de configuración de Canva.");
  return value;
}

function seal(id: string, data: unknown) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  cipher.setAAD(Buffer.from(id));
  const body = Buffer.concat([cipher.update(JSON.stringify(data), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

async function load<T>(id: string, schema: z.ZodType<T>): Promise<T | null> {
  const row = await prisma.cedulaCanva.findUnique({ where: { id } });
  if (!row) return null;
  const bytes = Buffer.from(row.encrypted, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const raw = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  return schema.parse(JSON.parse(raw.toString("utf8")));
}

// Only short-lived handshakes live in process memory. Restarting requires a new consent flow.
type Pending = { verifier: string; expires: number; state: string; code?: string; pin?: string };
const pending = new Map<string, Pending>();
function expire() {
  for (const [id, item] of pending) if (item.expires < Date.now()) pending.delete(id);
}

canvaAdmin.get("/", async (_req, res) => {
  const configured = await prisma.cedulaCanva.findUnique({ where: { id: "app" }, select: { updatedAt: true } });
  res.json({ configurada: !!configured, retorno: redirect });
});

canvaAdmin.post("/", async (req, res) => {
  if (!req.is("application/json")) return res.sendStatus(415);
  const credentials = config.parse(req.body);
  const encrypted = seal("app", credentials);
  await prisma.$transaction([
    prisma.cedulaCanva.deleteMany(),
    prisma.cedulaCanva.create({ data: { id: "app", encrypted } }),
  ]);
  pending.clear();
  res.status(204).end();
});

canvaAdmin.delete("/", async (_req, res) => {
  await prisma.cedulaCanva.deleteMany();
  pending.clear();
  res.status(204).end();
});

canvaDevice.post("/inicio", async (_req, res) => {
  const client = await load("app", config);
  if (!client) return res.status(503).json({ message: "Configura Canva en la administración de QR." });
  expire();
  if (pending.size >= 32) return res.sendStatus(429);
  const id = random();
  const verifier = random();
  const state = random();
  pending.set(id, { verifier, state, expires: Date.now() + 600000 });
  const query = new URLSearchParams({
    client_id: client.clientId, scope: "design:content:read", response_type: "code", redirect_uri: redirect,
    state, code_challenge_method: "S256", code_challenge: hash(verifier),
  });
  res.json({ id, url: "https://www.canva.com/api/oauth/authorize?" + query });
});

export function canvaReturn(req: Request, res: Response) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }).type("text/plain");
  expire();
  const request = [...pending.values()].find(p => p.state === req.query.state && !p.code);
  const code = req.query.code;
  if (!request || typeof code !== "string" || !code || code.length > 4096) {
    return res.status(400).send("Sesión vencida o autorización cancelada. Vuelve a ejecutar Conectar-Canva.cmd.");
  }
  request.code = code;
  request.pin = randomBytes(6).toString("hex").toUpperCase();
  request.expires = Date.now() + 120000;
  res.send("Artenova · Introduce este código en la consola donde iniciaste la conexión. No lo compartas.\n\n" + request.pin);
}

class ProviderError extends Error {
  constructor(readonly status: number) { super("Error de Canva"); }
}

async function api(path: string, authorization: string, body?: string, form = false) {
  const result = await fetch(base + path, {
    method: body ? "POST" : "GET", body, signal: AbortSignal.timeout(12000), redirect: "error",
    headers: { Authorization: authorization, "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" },
  });
  if (!result.ok) throw new ProviderError(result.status);
  return result.json();
}

async function exchange(client: Client, fields: Record<string, string>): Promise<Session> {
  const basic = Buffer.from(client.clientId + ":" + client.secret).toString("base64");
  const data = tokens.parse(await api("/oauth/token", "Basic " + basic, new URLSearchParams(fields).toString(), true));
  return { ...data, expires: Date.now() + data.expires_in * 1000 };
}

function problem(res: Response, error: unknown) {
  if (error instanceof ProviderError) {
    if (error.status === 429) return res.sendStatus(429);
    if (error.status === 401 || error.status === 400) return res.sendStatus(412);
    if (error.status === 403 || error.status === 404) return res.sendStatus(403);
  }
  return res.status(502).json({ message: "No se pudo procesar la respuesta de Canva." });
}

canvaDevice.post("/conectar", async (req, res) => {
  const { id, pin } = z.strictObject({ id: z.string().length(43), pin: z.string().regex(/^[A-F0-9]{12}$/) }).parse(req.body);
  expire();
  const entry = pending.get(id);
  pending.delete(id);
  if (!entry?.code || entry.pin !== pin) return res.sendStatus(412);
  const client = await load("app", config);
  if (!client) return res.sendStatus(503);
  try {
    const data = await exchange(client, { grant_type: "authorization_code", code: entry.code,
      code_verifier: entry.verifier, redirect_uri: redirect });
    const device = random();
    const name = hash(device);
    await prisma.cedulaCanva.create({ data: { id: name, encrypted: seal(name, data) } });
    res.json({ dispositivo: device });
  } catch (error) { problem(res, error); }
});

// A shared plate token alone must never grant access to someone's Canva library.
const refreshing = new Map<string, Promise<Session>>();
async function renew(id: string) {
  const existing = refreshing.get(id);
  if (existing) return existing;
  const operation = (async () => {
    const client = await load("app", config);
    const prev = await load(id, session);
    if (!client || !prev) throw new ProviderError(401);
    const result = await exchange(client, { grant_type: "refresh_token", refresh_token: prev.refresh_token });
    await prisma.cedulaCanva.update({ where: { id }, data: { encrypted: seal(id, result) } });
    return result;
  })();
  refreshing.set(id, operation);
  try { return await operation; } finally { refreshing.delete(id); }
}

const exportInput = z.union([
  z.strictObject({ design: z.string().regex(/^D[A-Za-z0-9_-]{5,63}$/), formato: z.enum(["pdf", "png"]) }),
  z.strictObject({ job: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/) }),
]);
const jobResponse = z.object({ job: z.object({
  id: z.string(), status: z.enum(["in_progress", "success", "failed"]), urls: z.array(z.string()).optional(),
}) });

canvaDevice.post("/exportar", async (req, res) => {
  const device = req.get("X-Artenova-Canva");
  if (!device || !/^[A-Za-z0-9_-]{43}$/.test(device)) return res.sendStatus(412);
  const id = hash(device);
  const input = exportInput.parse(req.body);
  const current = await load(id, session);
  if (!current) return res.sendStatus(412);
  const path = "job" in input ? "/exports/" + input.job : "/exports";
  const body = "design" in input ? JSON.stringify({
    design_id: input.design,
    format: input.formato === "pdf" ? { type: "pdf" } : { type: "png", width: 3200, lossless: true },
  }) : undefined;
  try {
    const valid = current.expires > Date.now() + 60000 ? current : await renew(id);
    const { job } = jobResponse.parse(await api(path, "Bearer " + valid.access_token, body));
    if (job.status === "failed") return res.sendStatus(422);
    if (job.status === "in_progress") return res.json({ job: job.id });
    if (job.urls?.length !== 1) return res.sendStatus(422);
    res.json({ url: job.urls[0] });
  } catch (error) { problem(res, error); }
});
