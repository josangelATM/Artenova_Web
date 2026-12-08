import { useState } from "react";
import { IconButton, InputAdornment, Stack, TextField, Typography } from "@mui/material";
import { Copy } from "lucide-react";
import { formatCurrency } from "@artenova/shared";
import { getItemLineTotal, type DraftItem } from "./adminOrderUi";
import { AdminSection } from "./adminUi";

function validAmount(value: string) {
  return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
}

function readyToQuote(item: DraftItem) {
  const quantity = Number(item.quantity);
  return item.productName.trim() !== "" && Number.isInteger(quantity) && quantity > 0
    && validAmount(item.unitPrice)
    && item.appliedAdjustments.every((charge) => charge.label.trim() !== "" && validAmount(charge.unitAmount));
}

function quoteMessage(items: DraftItem[], total: number, percent: number) {
  const lines = items.map((item) => {
    const subtotal = getItemLineTotal(item);
    const name = [item.productName.trim(), item.variantNameSnapshot.trim()].filter(Boolean).join(" — ");
    return [
      `${Number(item.quantity)} × ${name}`,
      `Precio por unidad: ${formatCurrency(subtotal / Number(item.quantity))}`,
      `Subtotal: ${formatCurrency(subtotal)}`,
    ].join("\n");
  });
  const totalCents = Math.round(total * 100);
  const depositCents = Math.round(totalCents * percent / 100);
  const summary = [
    `Total del pedido: ${formatCurrency(total)}`,
    `Porcentaje de abono: ${percent} %`,
    `Monto a abonar: ${formatCurrency(depositCents / 100)}`,
    `Saldo después del abono: ${formatCurrency((totalCents - depositCents) / 100)}`,
  ];
  return [...lines, summary.join("\n")].join("\n\n");
}

export function OrderQuoteSection({ items, total }: { items: DraftItem[]; total: number }) {
  const [percentage, setPercentage] = useState("");
  const [feedback, setFeedback] = useState({ message: "", status: "" });
  const percent = Number(percentage.replace(",", "."));
  const valid = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(percentage) && percent <= 100;
  const ready = items.length > 0 && items.every(readyToQuote);
  const message = valid && ready ? quoteMessage(items, total, percent) : "";

  async function copyMessage() {
    try {
      await navigator.clipboard.writeText(message);
      setFeedback({ message, status: "Mensaje copiado" });
    } catch {
      setFeedback({ message, status: "Selecciona el mensaje y cópialo manualmente." });
    }
  }

  return (
    <AdminSection title="Cotización para el cliente">
      <Stack spacing={1.5} alignItems="flex-start">
        <TextField label="Porcentaje de abono" size="small" value={percentage}
          onChange={(event) => setPercentage(event.target.value.trim())}
          error={Boolean(percentage) && !valid}
          helperText={percentage && !valid ? "Ingresa un porcentaje entre 0 y 100." : undefined}
          slotProps={{ htmlInput: { inputMode: "decimal" }, input: { endAdornment: <InputAdornment position="end">%</InputAdornment> } }}
        />
        <TextField fullWidth multiline minRows={3} label="Mensaje para el cliente" value={message}
          placeholder="Completa los productos y el porcentaje de abono para ver el mensaje."
          slotProps={{ input: { readOnly: true }, inputLabel: { shrink: true } }}
        />
        <IconButton aria-label="Copiar mensaje" title="Copiar mensaje" disabled={!message} onClick={() => void copyMessage()}>
          <Copy size={18} />
        </IconButton>
        <Typography role="status" variant="body2">{message && feedback.message === message ? feedback.status : ""}</Typography>
      </Stack>
    </AdminSection>
  );
}
