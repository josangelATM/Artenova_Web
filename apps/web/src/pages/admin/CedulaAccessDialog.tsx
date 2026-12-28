import { useState } from "react";
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from "@mui/material";
import { KeyRound } from "lucide-react";
import { api } from "../../lib/api";

export function CedulaAccessDialog() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<boolean>();
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<"rotate" | "revoke">();

  async function run(action: "read" | "rotate" | "revoke") {
    setBusy(true);
    setError("");
    setConfirm(undefined);
    setActive(undefined);
    try {
      if (action === "revoke") {
        await api.revokeCedulaToken();
        setActive(false);
      } else if (action === "rotate") {
        const result = await api.rotateCedulaToken();
        setToken(result.token);
        setActive(true);
      } else {
        setActive((await api.cedulaAccess()).activo);
      }
    } catch {
      setError("No se pudo confirmar el estado del acceso. Cierra y vuelve a consultar antes de repetir.");
    } finally {
      setBusy(false);
    }
  }

  function close() {
    if (busy) return;
    setOpen(false);
    setToken("");
    setConfirm(undefined);
  }

  return (
    <>
      <Button variant="outlined" startIcon={<KeyRound size={17} />} onClick={() => { setOpen(true); void run("read"); }}>
        Acceso a cédulas
      </Button>
      <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="cedula-access-title">
        <DialogTitle id="cedula-access-title">Acceso a cédulas</DialogTitle>
        <DialogContent>
          <Stack spacing={2} pt={1}>
            {error && <Alert severity="error">{error}</Alert>}
            {busy && <Typography>Consultando el servidor…</Typography>}
            {token ? (
              <>
                <Alert severity="success">Guarda el token en tu gestor de contraseñas y úsalo en las dos PC. Solo podrás verlo ahora.</Alert>
                <TextField label="Token de cédulas" value={token} slotProps={{ input: { readOnly: true } }}
                  onFocus={event => event.target.select()} />
              </>
            ) : active !== undefined && (
              <>
                <Typography>El token compartido permite crear, consultar y descargar placas QR desde Codex. Su estado es {active ? "activo" : "inactivo"}.</Typography>
                {confirm && <Alert severity="warning">
                  {confirm === "rotate" ? "Renovar invalidará el token actual. Configura el nuevo en las dos PC." :
                    "Revocar desactivará ambas PC. Las placas ya impresas seguirán funcionando."}
                </Alert>}
              </>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={close}>Cerrar</Button>
          {!token && active !== undefined && !confirm && (
            <>
              {active && <Button color="error" onClick={() => setConfirm("revoke")}>Revocar</Button>}
              <Button variant="contained" onClick={() => active ? setConfirm("rotate") : void run("rotate")}>
                {active ? "Renovar token" : "Generar token"}
              </Button>
            </>
          )}
          {confirm && <Button variant="contained" color="error" onClick={() => void run(confirm)}>
            {confirm === "rotate" ? "Confirmar renovación" : "Confirmar revocación"}
          </Button>}
        </DialogActions>
      </Dialog>
    </>
  );
}
