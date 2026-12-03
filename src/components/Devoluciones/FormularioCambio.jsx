import { useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { formatearFechaHora } from "../../utils/helpers";
import { limpiarCliente } from "../../utils/ordenar";
import {
  buscarPedidosVendidos,
  cantidadTexto,
  crearConstancia,
  detallePedidoOdoo,
  etiquetaEstadoOdoo,
  pesos,
} from "../../lib/notasCredito";
import { CampoObservaciones } from "./Observaciones";

// Un mismo formulario para dos cosas que se cargan igual: se busca un pedido que ya salió
// («Vendido» o «Control de venta») y se tildan artículos de ese pedido. Lo único que cambia son los textos y el sentido.
//   tipo "cambio"            → mercadería que el cliente cambia
//   tipo "pendiente_entrega" → mercadería que el cliente todavía no se llevó
// Las dos nacen pendientes y se confirman después con un botón.

const TEXTOS = {
  cambio: {
    sentido: "vuelve",
    titulo: "Nuevo cambio",
    obsEjemplo: "Ej: falla de fábrica, cambio por la misma medida...",
    etiquetaLista: "Mercadería que se cambia * (tildá y poné la cantidad)",
    columna: "Cambia",
    ariaCantidad: "Cantidad que cambia de",
    contador: "para cambiar",
    boton: "Guardar cambio",
  },
  pendiente_entrega: {
    sentido: "entregar",
    titulo: "Nuevo pendiente de entrega",
    obsEjemplo: "Ej: no había stock, queda para entregar cuando llegue...",
    etiquetaLista: "Mercadería que queda pendiente de entrega * (tildá y poné la cantidad)",
    columna: "Pendiente",
    ariaCantidad: "Cantidad pendiente de",
    contador: "pendientes de entrega",
    boton: "Guardar pendiente",
  },
};

const etiqueta = { fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" };
const aNumero = (txt) => Number(String(txt).replace(",", "."));

const CSS = `
.fc-t { width: 100%; border-collapse: collapse; font-size: 13px; }
.fc-t th { text-align: left; font-size: 10.5px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; padding: 9px 8px; background: var(--surface-container); border-bottom: 1px solid var(--border); }
.fc-t td { padding: 9px 8px; border-bottom: 1px solid var(--border); vertical-align: middle; }
.fc-t tbody tr:last-child td { border-bottom: none; }
.fc-t tr.elegida td { background: var(--primary-subtle); }
.fc-t .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.fc-t input[type=checkbox] { width: 17px; height: 17px; cursor: pointer; }
.fc-cant { width: 70px; text-align: right; padding: 6px 8px !important; }
.fc-cant.mal { border-color: var(--danger) !important; }
.fc-res { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; align-items: center; width: 100%; text-align: left; padding: 11px 14px; border: none; border-bottom: 1px solid var(--border); background: var(--surface); color: var(--text); cursor: pointer; font: inherit; }
.fc-res:last-child { border-bottom: none; }
.fc-res:hover:not(:disabled) { background: var(--primary-subtle); }
.fc-res:disabled { cursor: not-allowed; opacity: 0.55; }
`;

export default function FormularioCambio({ onClose, onCreada, tipo = "cambio" }) {
  const t = TEXTOS[tipo] || TEXTOS.cambio;
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [pedido, setPedido] = useState(null);
  const [lineas, setLineas] = useState([]);
  const [filtro, setFiltro] = useState("");
  const [elegidas, setElegidas] = useState({}); // linea_odoo_id -> cantidad (texto)
  const [observaciones, setObservaciones] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const buscar = async () => {
    const q = texto.trim();
    if (!q) return;
    setError("");
    setBuscando(true);
    setResultados(null);
    try {
      const r = await buscarPedidosVendidos(q);
      const lista = r.resultados || [];
      setResultados(lista);
      if (lista.length === 1 && lista[0].vendido) elegir(lista[0]);
    } catch (e) {
      setError(e.message);
    } finally {
      setBuscando(false);
    }
  };

  const elegir = async (r) => {
    setError("");
    setCargando(true);
    try {
      const det = await detallePedidoOdoo(r.odoo_id);
      setPedido(det.pedido);
      setLineas(det.lineas || []);
      setElegidas({});
      setResultados(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setCargando(false);
    }
  };

  const alternar = (l) =>
    setElegidas((prev) => {
      const sig = { ...prev };
      if (l.linea_odoo_id in sig) delete sig[l.linea_odoo_id];
      else sig[l.linea_odoo_id] = String(l.cantidad).replace(".", ",");
      return sig;
    });

  const cantValida = (l) => {
    const c = aNumero(elegidas[l.linea_odoo_id]);
    return Number.isFinite(c) && c > 0 && c <= l.cantidad + 0.00001;
  };

  const visibles = useMemo(() => {
    const q = filtro.trim().toLowerCase();
    if (!q) return lineas;
    return lineas.filter((l) => l.producto.toLowerCase().includes(q) || (l.codigo || "").toLowerCase().includes(q));
  }, [lineas, filtro]);

  const vuelve = lineas.filter((l) => l.linea_odoo_id in elegidas);
  const vuelveMal = vuelve.some((l) => !cantValida(l));
  const puedeGuardar = pedido && vuelve.length > 0 && !vuelveMal;

  const guardar = async () => {
    if (!puedeGuardar) return;
    setError("");
    setGuardando(true);
    const items = [
      ...vuelve.map((l) => ({
        sentido: t.sentido,
        linea_odoo_id: l.linea_odoo_id,
        codigo: l.codigo,
        producto: l.producto,
        cantidad: aNumero(elegidas[l.linea_odoo_id]),
      })),
    ];
    const cliente = {
      cliente: pedido.cliente,
      cliente_odoo_id: pedido.cliente_odoo_id,
      domicilio: pedido.domicilio,
      localidad: pedido.localidad,
    };
    try {
      const obs = observaciones.trim();
      const id = await crearConstancia({ tipo, cliente, items, pedido, observaciones: obs });
      onCreada({
        id,
        tipo,
        estado: "pendiente",
        created_at: new Date().toISOString(),
        numero_pedido: pedido.numero_pedido,
        cliente: pedido.cliente,
        cliente_domicilio: pedido.domicilio || null,
        cliente_localidad: pedido.localidad || null,
        observaciones: obs || null,
        items: items.map((i, k) => ({ ...i, id: k + 1 })),
      });
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  const cerrar = () => !guardando && onClose();

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && cerrar()}>
      <style>{CSS}</style>
      <div className="modal" style={{ maxWidth: 820 }}>
        <div className="modal-header">
          <h3 style={{ fontFamily: "Montserrat, sans-serif", fontSize: 16, fontWeight: 700 }}>{t.titulo}</h3>
          <button className="btn-icon" onClick={cerrar} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="form-group">
            <label className="form-label">Pedido o cliente *</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="input"
                placeholder="Número de pedido o nombre del cliente"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !buscando && buscar()}
                autoFocus={!pedido}
                autoComplete="off"
                style={{ flex: 1 }}
              />
              <button className="btn btn-primary" onClick={buscar} disabled={buscando}>
                {buscando ? <span className="spinner" /> : <Search size={15} />} Buscar
              </button>
            </div>
            {!pedido && !resultados && (
              <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>Pedidos en estado «Vendido» o «Control de venta» del último año.</p>
            )}
          </div>

          {error && (
            <div style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 }}>
              {error}
            </div>
          )}

          {resultados && (
            <div className="form-group">
              {resultados.length === 0 ? (
                <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
                  No hay pedidos en «Vendido» ni «Control de venta» que coincidan.
                </p>
              ) : (
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}>
                  {resultados.map((r) => (
                    <button key={r.odoo_id} className="fc-res" disabled={!r.vendido || cargando} onClick={() => elegir(r)}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{limpiarCliente(r.cliente) || r.cliente}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          #{r.numero_pedido} · {formatearFechaHora(r.fecha)}
                          {" · "}
                          {etiquetaEstadoOdoo(r.estado_odoo)}
                          {!r.vendido ? " · No se puede cargar" : ""}
                        </div>
                      </div>
                      <div style={{ fontWeight: 700 }}>{pesos(r.monto)}</div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {cargando && (
            <div style={{ display: "flex", alignItems: "center", gap: 8, color: "var(--text-muted)", fontSize: 13, padding: "8px 0" }}>
              <span className="spinner" /> Trayendo el pedido de Odoo…
            </div>
          )}

          {pedido && !cargando && (
            <>
              <div className="form-group">
                <div style={{ padding: "12px 14px", borderRadius: 8, background: "var(--primary-subtle)", border: "1px solid var(--primary)" }}>
                  <div style={{ ...etiqueta, color: "var(--primary)" }}>Pedido #{pedido.numero_pedido}</div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: "var(--primary)" }}>{pedido.cliente}</div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                    {[pedido.domicilio, pedido.localidad].filter(Boolean).join(" · ") || "Sin domicilio en Odoo"}
                  </div>
                </div>
              </div>

              <CampoObservaciones
                valor={observaciones}
                onCambio={setObservaciones}
                placeholder={t.obsEjemplo}
              />

              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">{t.etiquetaLista}</label>
                <input
                  className="input"
                  placeholder="Buscar producto o código"
                  value={filtro}
                  onChange={(e) => setFiltro(e.target.value)}
                  style={{ marginBottom: 8, width: "100%" }}
                />
                <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflowX: "auto" }}>
                  <table className="fc-t">
                    <thead>
                      <tr>
                        <th style={{ width: 30 }} />
                        <th>Artículo</th>
                        <th className="n">Vendido</th>
                        <th className="n">{t.columna}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibles.map((l) => {
                        const elegida = l.linea_odoo_id in elegidas;
                        return (
                          <tr key={l.linea_odoo_id} className={elegida ? "elegida" : ""}>
                            <td>
                              <input type="checkbox" checked={elegida} onChange={() => alternar(l)} aria-label={`${t.ariaCantidad} ${l.producto}`} />
                            </td>
                            <td style={{ cursor: "pointer" }} onClick={() => alternar(l)}>
                              {l.producto}
                              {l.codigo && <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>{l.codigo}</div>}
                            </td>
                            <td className="n">{cantidadTexto(l.cantidad)}</td>
                            <td className="n">
                              {elegida && (
                                <input
                                  className={`input fc-cant${cantValida(l) ? "" : " mal"}`}
                                  inputMode="decimal"
                                  value={elegidas[l.linea_odoo_id]}
                                  onChange={(e) =>
                                    setElegidas((p) => ({ ...p, [l.linea_odoo_id]: e.target.value.replace(/[^\d.,]/g, "") }))
                                  }
                                  aria-label={`${t.ariaCantidad} ${l.producto}`}
                                />
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {visibles.length === 0 && (
                        <tr>
                          <td colSpan={4} style={{ textAlign: "center", color: "var(--text-muted)", padding: 18 }}>
                            {lineas.length ? "Ningún producto coincide" : "El pedido no tiene productos"}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

            </>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span style={{ fontSize: 12.5, color: vuelveMal ? "var(--danger)" : "var(--text-secondary)" }}>
            {vuelveMal ? "Revisá las cantidades en rojo" : pedido ? `${vuelve.length} ${vuelve.length === 1 ? "artículo" : "artículos"} ${t.contador}` : ""}
          </span>
          <div style={{ display: "flex", gap: 10 }}>
            <button className="btn btn-ghost" onClick={cerrar}>
              Cancelar
            </button>
            <button className="btn btn-primary" onClick={guardar} disabled={guardando || !puedeGuardar}>
              {guardando ? <span className="spinner" /> : null} {t.boton}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
