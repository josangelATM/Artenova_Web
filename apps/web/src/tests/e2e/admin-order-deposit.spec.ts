import { expect, test } from "@playwright/test";

test("copia el primer abono con los productos actuales aunque el pedido esté pagado", async ({ page, context }) => {
  const order = {
    id: "prueba", code: "A-001", status: "nuevo", customerName: "Ana", customerWhatsapp: "60000000",
    contactMethod: "whatsapp", items: [{
      id: "item", productName: "Taza", variantNameSnapshot: "Azul", quantity: 2, unitPrice: 20,
      appliedAdjustments: [{ label: "Extra", unitAmount: 1, quantity: 2, totalAmount: 2 }],
    }],
    paidTotal: 42, balance: 0, isPaid: true,
    payments: [5.36, 36.64].map((amount, i) => ({
      id: String(i), amount, method: "yappy", createdAt: `2026-08-1${i}T10:00:00Z`,
    })),
  };
  const writes: string[] = [];
  await page.route("**/api/admin/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") writes.push(request.url());
    const url = request.url();
    return route.fulfill({ json: url.endsWith("/me") ? { id: "admin" } : url.endsWith("/products") ? [] : order });
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/admin/pedidos/prueba");
  const copy = page.getByRole("button", { name: "Copiar mensaje" });
  await copy.click();
  await expect(page.getByText("Mensaje copiado", { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.replace(/\r\n/g, "\n")).toBe([
    "*2* × Taza — Azul", "Precio por unidad: *B/.21.00*", "Subtotal: *B/.42.00*", "",
    "Total del pedido: *B/.42.00*", "Porcentaje de abono: *12.76 %*", "Monto a abonar: *B/.5.36*",
    "Saldo después del abono: *B/.36.64*",
  ].join("\n"));
  await page.getByLabel("Cantidad", { exact: true }).first().fill("1");
  await expect(page.getByLabel("Mensaje para el cliente")).toContainText("Saldo después del abono: B/.15.64");
  expect(writes).toEqual([]);

  await page.route("**/api/admin/orders/prueba", (route) => route.fulfill({
    json: { ...order, payments: [], paidTotal: 0, balance: 42, isPaid: false },
  }));
  await page.route("**/api/admin/orders/prueba/payments", (route) => route.fulfill({
    json: { ...order, payments: order.payments.slice(0, 1), paidTotal: 5.36, balance: 36.64, isPaid: false },
  }));
  await page.reload();
  await expect(page.getByText("Sin abonos.")).toBeVisible();
  await expect(copy).toHaveCount(0);
  await page.getByLabel("Monto", { exact: true }).last().fill("5.36");
  await page.getByRole("button", { name: "Registrar abono" }).click();
  await expect(copy).toBeEnabled();
  await expect(page.getByLabel("Mensaje para el cliente")).toContainText("Porcentaje de abono: 12.76 %");
});

test("sincroniza el primer abono y guarda el monto mostrado en el mensaje", async ({ page, context }) => {
  await page.route("**/api/admin/me", (route) => route.fulfill({ json: { id: "admin" } }));
  await page.route("**/api/admin/products", (route) => route.fulfill({ json: [{
    id: "taza", name: "Taza", variants: [{ id: "azul", name: "Azul", isActive: true, pricingSummary: { finalPrice: 12.5 } }],
  }, {
    id: "placa", name: "Placa personalizada de nacimiento con foto",
    variants: [{ id: "placa-base", name: " PLACA personalizada  de nacimiento con foto ", isActive: true, pricingSummary: { finalPrice: 1.5 } }],
  }] }));
  await page.route("**/api/admin/orders", (route) => route.fulfill({ json: { id: "prueba" } }));
  await page.goto("/admin/pedidos/nuevo");
  const copy = page.getByRole("button", { name: "Copiar mensaje" });
  const percentage = page.getByLabel("Porcentaje de abono");
  const preview = page.getByLabel("Mensaje para el cliente");
  const amountInput = page.getByLabel("Monto", { exact: true }).first();
  await expect(percentage).toHaveCount(0);
  await page.getByRole("button", { name: "Agregar abono" }).click();
  await amountInput.fill("10");
  await expect(percentage).toHaveValue("");
  await expect(copy).toBeDisabled();
  await page.getByLabel("Producto", { exact: true }).fill("Taza");
  await page.getByRole("option", { name: "Taza" }).click();
  await page.getByLabel("Cantidad", { exact: true }).fill("3");
  await percentage.fill("30");
  await expect(amountInput).toHaveValue("11.25");
  await expect(preview).toContainText([
    "3 × Taza — Azul", "Precio por unidad: B/.12.50", "Subtotal: B/.37.50", "",
    "Total del pedido: B/.37.50", "Porcentaje de abono: 30 %", "Monto a abonar: B/.11.25",
    "Saldo después del abono: B/.26.25",
  ].join("\n"));
  await page.getByRole("button", { name: "Agregar cargo" }).click();
  await page.getByLabel("Cargo", { exact: true }).fill("Grabado");
  await page.getByLabel("Monto por unidad").fill("1");
  await expect(amountInput).toHaveValue("12.15");
  await page.getByRole("button", { name: "Agregar item" }).click();
  await expect(copy).toBeDisabled();
  await page.getByLabel("Producto", { exact: true }).last().fill("Placa");
  await page.getByRole("option", { name: "Placa personalizada de nacimiento con foto" }).click();
  for (const invalid of ["101", "-1", ""]) {
    await percentage.fill(invalid);
    await expect(copy).toBeDisabled();
    await expect(preview.locator("strong")).toHaveCount(0);
  }
  for (const [input, amount, balance] of [["0", "0.00", "42.00"], ["100", "42.00", "0.00"], ["12,75", "5.36", "36.64"]] as const) {
    await percentage.fill(input);
    const text = await preview.innerText();
    expect(text).toContain("Precio por unidad: B/.13.50\nSubtotal: B/.40.50");
    expect(text).toContain("1 × Placa personalizada de nacimiento con foto\n");
    expect(text).toContain(`Monto a abonar: B/.${amount}\nSaldo después del abono: B/.${balance}`);
  }
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await copy.click();
  await expect(page.getByText("Mensaje copiado", { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  await expect(preview.locator("strong")).toHaveText(["3", "B/.13.50", "B/.40.50", "1", "B/.1.50", "B/.1.50", "B/.42.00", "12.75 %", "B/.5.36", "B/.36.64"]);
  expect(copied.replace(/\r\n/g, "\n")).toBe([
    "*3* × Taza — Azul", "Precio por unidad: *B/.13.50*", "Subtotal: *B/.40.50*", "",
    "*1* × Placa personalizada de nacimiento con foto", "Precio por unidad: *B/.1.50*", "Subtotal: *B/.1.50*", "",
    "Total del pedido: *B/.42.00*", "Porcentaje de abono: *12.75 %*", "Monto a abonar: *B/.5.36*",
    "Saldo después del abono: *B/.36.64*",
  ].join("\n"));
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error("denied"); }; });
  await copy.click();
  await expect(page.getByText("Selecciona el mensaje y cópialo manualmente.")).toBeVisible();
  await amountInput.fill("");
  await expect(percentage).toHaveValue("");
  await amountInput.fill("5,36");
  await expect(percentage).toHaveValue("12.76");
  await page.getByLabel("Cantidad", { exact: true }).first().fill("3000");
  await expect(amountInput).toHaveValue("5.36");
  await expect(percentage).toHaveValue("0.01");
  await expect(preview).toContainText("Monto a abonar: B/.5.36");
  await page.getByRole("button", { name: "Agregar abono" }).click();
  await expect(percentage).toHaveCount(1);
  await page.getByLabel("Monto", { exact: true }).last().fill("2");
  const saved = page.waitForRequest((request) => request.url().endsWith("/api/admin/orders") && request.method() === "POST");
  await page.getByRole("button", { name: "Guardar pedido" }).last().click();
  expect((await saved).postDataJSON().payments).toEqual([
    { amount: 5.36, method: "yappy", reference: null, note: null },
    { amount: 2, method: "yappy", reference: null, note: null },
  ]);
});
