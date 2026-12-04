import { useState } from "react";
import ListaNotasCredito, { CSS_NC } from "../Devoluciones/ListaNotasCredito";
import CuentasPendientes from "./CuentasPendientes";
import { useCuentasPendientes } from "../../hooks/useCuentasPendientes";

const SECCIONES = [
  {
    key: "notas",
    label: "Notas de crédito",
    bajada: "Hacé cada nota de crédito en Odoo y después marcala como realizada para que quede registrada.",
  },
  {
    key: "cuentas",
    label: "Cuentas pendientes",
    bajada: "Clientes que no pueden retirar mercadería por deuda. Expedición los ve marcados en sus pedidos.",
  },
];

// Caja: notas de crédito para hacer a mano en Odoo, y la lista de clientes
// con la cuenta pendiente que no pueden retirar.
export default function CajaView() {
  const [seccion, setSeccion] = useState("notas");
  const { cuentas } = useCuentasPendientes();
  const actual = SECCIONES.find((s) => s.key === seccion);

  return (
    <div className="mp-pagina">
      <style>{CSS_NC}</style>
      <div className="mp-cabecera" style={{ marginBottom: 16 }}>
        <h2 className="mp-titulo">Caja</h2>
      </div>

      <div style={{ display: "flex", gap: 0, borderBottom: "2px solid var(--border)", marginBottom: 16 }}>
        {SECCIONES.map((s) => (
          <button
            key={s.key}
            onClick={() => setSeccion(s.key)}
            style={{
              background: "none",
              border: "none",
              cursor: "pointer",
              padding: "9px 2px 10px",
              marginRight: 26,
              fontSize: 14.5,
              fontWeight: 600,
              color: seccion === s.key ? "var(--primary)" : "var(--text-secondary)",
              borderBottom: `2px solid ${seccion === s.key ? "var(--primary)" : "transparent"}`,
              marginBottom: -2,
            }}
          >
            {s.label}
            {s.key === "cuentas" && cuentas.length > 0 && (
              <span style={{ fontSize: 12, opacity: 0.75, marginLeft: 5 }}>{cuentas.length}</span>
            )}
          </button>
        ))}
      </div>

      <p style={{ color: "var(--text-secondary)", fontSize: 13.5, marginBottom: 18 }}>{actual.bajada}</p>

      {seccion === "notas" ? <ListaNotasCredito modo="caja" /> : <CuentasPendientes />}
    </div>
  );
}
