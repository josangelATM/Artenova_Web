import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { CedulaAccessDialog } from "../pages/admin/CedulaAccessDialog";

const api = vi.hoisted(() => ({ cedulaAccess: vi.fn(), rotateCedulaToken: vi.fn(), revokeCedulaToken: vi.fn() }));
vi.mock("../lib/api", () => ({ api }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("shows a new token only once and confirms global revocation", async () => {
  api.cedulaAccess.mockResolvedValueOnce({ activo: false }).mockResolvedValue({ activo: true });
  api.rotateCedulaToken.mockResolvedValue({ token: "prueba" });
  api.revokeCedulaToken.mockResolvedValue(undefined);
  render(<CedulaAccessDialog />);
  const click = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));
  await click("Acceso a cédulas");
  await click("Generar token");
  expect(await screen.findByDisplayValue("prueba")).toHaveAttribute("readonly");
  await click("Cerrar");
  await waitFor(() => expect(screen.queryByDisplayValue("prueba")).toBeNull());
  await click("Acceso a cédulas");
  await click("Renovar token");
  expect(api.rotateCedulaToken).toHaveBeenCalledTimes(1);
  await click("Confirmar renovación");
  expect(await screen.findByDisplayValue("prueba")).toBeInTheDocument();
  await click("Cerrar");
  await click("Acceso a cédulas");
  await click("Revocar");
  expect(api.revokeCedulaToken).not.toHaveBeenCalled();
  await click("Confirmar revocación");
  expect(await screen.findByText("Generar token")).toBeInTheDocument();
  expect(api.revokeCedulaToken).toHaveBeenCalledTimes(1);
});
