CREATE TABLE "CedulaAccess" (
  "id" INTEGER PRIMARY KEY CHECK ("id" = 1),
  "digest" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "QRCode" ADD COLUMN "cedulaRef" TEXT;
CREATE UNIQUE INDEX "QRCode_cedulaRef_key" ON "QRCode"("cedulaRef");
