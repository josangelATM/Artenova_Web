import { Fragment, useState } from "react";
import { Box, IconButton, InputAdornment, Stack, TextField, Typography } from "@mui/material";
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

function quoteLines(items: DraftItem[], total: number, percent: number) {
  const lines = items.flatMap((item) => {
    const subtotal = getItemLineTotal(item);
    const product = item.productName.trim().replace(/\s+/g, " ");
    const variant = item.variantNameSnapshot.trim().replace(/\s+/g, " ");
    const distinctVariant = variant && product.normalize("NFKC").localeCompare(variant.normalize("NFKC"), "es", { sensitivity: "base" }) !== 0;
    const name = distinctVariant ? `${product} — ${variant}` : product;
    return [
      { prefix: "", value: String(Number(item.quantity)), suffix: ` × ${name}\n` },
      { prefix: "Precio por unidad: ", value: formatCurrency(subtotal / Number(item.quantity)), suffix: "\n" },
      { prefix: "Subtotal: ", value: formatCurrency(subtotal), suffix: "\n\n" },
    ];
  });
  const totalCents = Math.round(total * 100);
  const depositCents = Math.round(totalCents * percent / 100);
  return [
    ...lines,
    { prefix: "Total del pedido: ", value: formatCurrency(total), suffix: "\n" },
    { prefix: "Porcentaje de abono: ", value: `${percent} %`, suffix: "\n" },
    { prefix: "Monto a abonar: ", value: formatCurrency(depositCents / 100), suffix: "\n" },
    { prefix: "Saldo después del abono: ", value: formatCurrency((totalCents - depositCents) / 100), suffix: "" },
  ];
}

export function OrderQuoteSection({ items, total }: { items: DraftItem[]; total: number }) {
  const [percentage, setPercentage] = useState("");
  const [feedback, setFeedback] = useState({ message: "", status: "" });
  const percent = Number(percentage.replace(",", "."));
  const valid = /^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(percentage) && percent <= 100;
  const ready = items.length > 0 && items.every(readyToQuote);
  const lines = valid && ready ? quoteLines(items, total, percent) : [];
  const message = lines.map(({ prefix, value, suffix }) => `${prefix}*${value}*${suffix}`).join("");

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
        <Box component="section" aria-label="Mensaje para el cliente" sx={{ width: "100%", border: 1, borderColor: "divider", borderRadius: 1, p: 1.5 }}>
          <Typography variant="subtitle2" gutterBottom>Mensaje para el cliente</Typography>
          {message ? <Typography component="div" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {lines.map(({ prefix, value, suffix }, index) => (
              <Fragment key={index}>{prefix}<strong>{value}</strong>{suffix}</Fragment>
            ))}
          </Typography> : <Typography color="text.secondary">Completa los productos y el porcentaje de abono para ver el mensaje.</Typography>}
        </Box>
        <IconButton aria-label="Copiar mensaje" title="Copiar mensaje" disabled={!message} onClick={() => void copyMessage()}>
          <Copy size={18} />
        </IconButton>
        <Typography role="status" variant="body2">{message && feedback.message === message ? feedback.status : ""}</Typography>
      </Stack>
    </AdminSection>
  );
}
