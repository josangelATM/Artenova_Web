import { useState } from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, TextField, Typography } from "@mui/material";
import { Download } from "lucide-react";
import { api } from "../../lib/api";

export function CanvaSettingsDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<{ configurada: boolean; retorno: string }>();
  const [error, setError] = useState("");
  const [clientId, setClientId] = useState("");
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState<"save" | "delete">();

  function clear() {
    setSecret("");
    setClientId("");
    setConfirm(undefined);
    setError("");
  }
  async function operate(action: "read" | "save" | "delete") {
    setBusy(true);
    setError("");
    try {
      if (action === "save") await api.saveCanvaSettings(clientId.trim(), secret.trim());
      if (action === "delete") await api.removeCanvaSettings();
      clear();
      setConfig(await api.canvaSettings());
    } catch {
      setError("No se pudo completar la operación. Revisa tus credenciales y vuelve a consultar la configuración.");
    } finally {
      setSecret("");
      setConfirm(undefined);
      setBusy(false);
    }
  }
  function close() {
    if (!busy) { clear(); setConfig(undefined); setOpen(false); }
  }
  return <>
    <Button startIcon={<Download size={17} />} onClick={() => { setOpen(true); void operate("read"); }}>Canva</Button>
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="canva-title">
      <DialogTitle id="canva-title">Exportación de cédulas desde Canva</DialogTitle>
      <DialogContent>
        <Stack spacing={2} pt={1}>
          {error && <Alert severity="error">{error}</Alert>}
          {busy && <Typography>Consultando Artenova…</Typography>}
          {config && !confirm && <>
            {config.configurada && <Alert severity="success">Credenciales guardadas. Ejecuta Conectar-Canva.cmd en cada PC para autorizar la descarga.</Alert>}
            <Typography>En <Link href="https://www.canva.com/developers/apps" target="_blank" rel="noreferrer">Canva Developers</Link>, habilita las API REST en Outside Canva. Selecciona el permiso <strong>design:content:read</strong> y registra esta dirección.</Typography>
            <TextField label="URL de retorno" value={config.retorno} slotProps={{ input: { readOnly: true } }} onFocus={e => e.target.select()} />
            <TextField label="Client ID" value={clientId} onChange={e => setClientId(e.target.value)} autoComplete="off" />
            <TextField label="Client secret" type="password" value={secret} autoComplete="new-password"
              helperText="El secreto se guarda cifrado en el servidor." onChange={e => setSecret(e.target.value)} />
          </>}
          {confirm && <Alert severity="warning">Si {confirm === "save" ? "sustituyes" : "eliminas"} las credenciales, se desconectarán todas las PC de la API de Canva. Tus QR seguirán funcionando.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy}>Cerrar</Button>
        {config && !confirm && <>
          {config.configurada && <Button color="error" disabled={busy} onClick={() => setConfirm("delete")}>Desconectar</Button>}
          <Button variant="contained" disabled={busy || !clientId.trim() || !secret.trim()}
            onClick={() => config.configurada ? setConfirm("save") : void operate("save")}>
            {config.configurada ? "Reemplazar" : "Guardar"}
          </Button>
        </>}
        {confirm && <Button color="error" disabled={busy} onClick={() => void operate(confirm)}>Confirmar</Button>}
      </DialogActions>
    </Dialog>
  </>;
}
