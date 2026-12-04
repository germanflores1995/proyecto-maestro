import { LISTAS, cuentaDelPedido } from "../../lib/cuentasPendientes";

// Marca de «cuenta pendiente» sobre un pedido. Se ve en Expedición y en Mis pedidos
// para que nadie despache mercadería sin saber que el cliente tiene deuda.
export default function MarcaCuenta({ pedido, indice, tamano = 14 }) {
  const cuenta = cuentaDelPedido(pedido, indice);
  if (!cuenta) return null;
  const l = LISTAS[cuenta.estado];
  return (
    <span
      title={`${l.label} · ${l.descripcion}`}
      aria-label={l.label}
      style={{ marginLeft: 5, fontSize: tamano, lineHeight: 1, verticalAlign: "-1px", cursor: "help" }}
    >
      {l.icono}
    </span>
  );
}

// Bloque grande, para el detalle del pedido
export function AvisoCuenta({ pedido, indice }) {
  const cuenta = cuentaDelPedido(pedido, indice);
  if (!cuenta) return null;
  const l = LISTAS[cuenta.estado];
  return (
    <div
      style={{
        marginBottom: 14,
        padding: "11px 13px",
        borderRadius: 10,
        border: `1px solid ${l.color}`,
        borderLeft: `5px solid ${l.color}`,
        background: l.fondo,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, fontWeight: 800, color: l.color, textTransform: "uppercase", letterSpacing: "0.04em" }}>
        {l.icono} {l.label}
      </div>
      <div style={{ fontSize: 13, marginTop: 4 }}>
        {l.descripcion}
        {l.bloquea ? " El pedido no se puede marcar como entregado hasta que Caja lo saque de la lista." : ""}
      </div>
      {cuenta.observaciones && (
        <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>{cuenta.observaciones}</div>
      )}
    </div>
  );
}
