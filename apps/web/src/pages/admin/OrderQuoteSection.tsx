import { Fragment, useState } from "react";
import { Box, IconButton, Stack, Typography } from "@mui/material";
import { Copy } from "lucide-react";
import { formatCurrency } from "@artenova/shared";
import { getItemLineTotal, type DraftItem } from "./adminOrderUi";

function validAmount(value: string) {
  return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
}

function readyToQuote(item: DraftItem) {
  const quantity = Number(item.quantity);
  return item.productName.trim() !== "" && Number.isInteger(quantity) && quantity > 0
    && validAmount(item.unitPrice)
    && item.appliedAdjustments.every((charge) => charge.label.trim() !== "" && validAmount(charge.unitAmount));
}

function quoteLines(items: DraftItem[], total: number, percent: number, amount: number) {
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
  const depositCents = Math.round(amount * 100);
  return [
    ...lines,
    { prefix: "Total del pedido: ", value: formatCurrency(total), suffix: "\n" },
    { prefix: "Porcentaje de abono: ", value: `${percent} %`, suffix: "\n" },
    { prefix: "Monto a abonar: ", value: formatCurrency(depositCents / 100), suffix: "\n" },
    { prefix: "Saldo después del abono: ", value: formatCurrency((totalCents - depositCents) / 100), suffix: "" },
  ];
}

export function depositPercentage(amount: number, total: number) {
  return total > 0 ? String(Number((amount * 100 / total).toFixed(2))) : "";
}

export function OrderQuoteSection({ items, total, percentage, amount, saved = false }: { items: DraftItem[]; total: number; percentage: string; amount: string; saved?: boolean }) {
  const [feedback, setFeedback] = useState({ message: "", status: "" });
  const percent = Number(percentage.replace(",", "."));
  const valid = percentage !== "" && validAmount(amount) && Number(amount) <= total;
  const ready = items.length > 0 && items.every(readyToQuote);
  const lines = valid && ready ? quoteLines(items, total, percent, Number(amount)) : [];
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
      <Stack spacing={1.5} alignItems="flex-start">
        <Box component="section" aria-label="Mensaje para el cliente" sx={{ width: "100%", border: 1, borderColor: "divider", borderRadius: 1, p: 1.5 }}>
          <Typography variant="subtitle2" gutterBottom>Mensaje para el cliente</Typography>
          {message ? <Typography component="div" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {lines.map(({ prefix, value, suffix }, index) => (
              <Fragment key={index}>{prefix}<strong>{value}</strong>{suffix}</Fragment>
            ))}
          </Typography> : <Typography color="text.secondary">
            {saved
              ? "Revisa los productos y el total del pedido. El total debe ser positivo y cubrir el primer abono."
              : "Completa los productos e ingresa el monto o el porcentaje del primer abono para ver el mensaje."}
          </Typography>}
        </Box>
        <IconButton aria-label="Copiar mensaje" title="Copiar mensaje" disabled={!message} onClick={() => void copyMessage()}>
          <Copy size={18} />
        </IconButton>
        <Typography role="status" variant="body2">{message && feedback.message === message ? feedback.status : ""}</Typography>
      </Stack>
  );
}
