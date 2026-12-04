import { useEffect, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, PackageCheck, Printer, Undo2, X } from "lucide-react";
import { imprimirComprobante } from "../../lib/imprimir";
import { BloqueObservaciones, ObservacionesCaja } from "./Observaciones";
import { useAuth } from "../../contexts/AuthContext";
import { formatearFechaHora } from "../../utils/helpers";
import {
  anularNotaCredito,
  cantidadTexto,
  devolverStockOdoo,
  guardarObservacionesCaja,
  marcarNotaRealizada,
  marcarRetornoManual,
  retornoHecho,
  revisarRetornoStock,
  pesos,
  pesosUnitario,
} from "../../lib/notasCredito";

const ESTADOS = {
  pendiente: { label: "Pendiente", color: "var(--warning)", bg: "var(--warning-bg)" },
  realizada: { label: "Realizada", color: "var(--success)", bg: "var(--success-bg)" },
  anulada: { label: "Anulada", color: "var(--text-muted)", bg: "var(--surface-container)" },
};

const CSS_TABLA = `
.nci-scroll { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
.nci { width: 100%; border-collapse: collapse; font-size: 13px; }
.nci th { text-align: left; font-size: 10.5px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; padding: 9px 10px; background: var(--surface-container); border-bottom: 1px solid var(--border); white-space: nowrap; }
.nci td { padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
.nci tbody tr:last-child td { border-bottom: none; }
.nci .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.nci tfoot td { font-weight: 800; border-top: 2px solid var(--border); border-bottom: none; font-size: 14px; }
.nci-cod { color: var(--text-muted); font-size: 11.5px; }
@media (max-width: 640px) { .nci .nci-movil-no { display: none; } }
`;

// Tabla de productos de una nota de crédito (como la hoja de Odoo)
export function TablaItems({ items, total }) {
  return (
    <div className="nci-scroll">
      <style>{CSS_TABLA}</style>
      <table className="nci">
        <thead>
          <tr>
            <th className="n">Cant.</th>
            <th>Artículo</th>
            <th className="n nci-movil-no">P.U.</th>
            <th className="n nci-movil-no">Desc.</th>
            <th className="n">Total</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, k) => (
            <tr key={i.id || i.linea_odoo_id || k}>
              <td className="n">{cantidadTexto(i.cantidad)}</td>
              <td>
                {i.producto}
                {i.codigo ? <div className="nci-cod">{i.codigo}</div> : null}
              </td>
              <td className="n nci-movil-no">{pesosUnitario(i.precio_unitario)}</td>
              <td className="n nci-movil-no">{Number(i.descuento) ? pesos(i.descuento) : "—"}</td>
              <td className="n">{pesos(i.total)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={2}>Total</td>
            <td className="nci-movil-no" />
            <td className="nci-movil-no" />
            <td className="n">{pesos(total)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function Info({ label, value }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>
        {label}
      </div>
      <div style={{ fontSize: 13.5, fontWeight: 600, marginTop: 2 }}>{value}</div>
    </div>
  );
}

// Imprime una nota de crédito con el encabezado de la hoja de Odoo
export function imprimirNotaCredito(n) {
  const items = n.items || [];
  imprimirComprobante({
    titulo: "NOTA DE CRÉDITO",
    archivo: "nota_de_credito",
    numero: n.id,
    // El sello solo se imprime si la nota está anulada: el comprobante que se entrega
    // al cliente no debe mostrar «Pendiente» ni «Realizada».
    estado: n.estado === "anulada" ? { texto: "Anulada", clase: "anulada" } : null,
    fecha: n.created_at,
    pedido: n.numero_pedido,
    cliente: n.cliente,
    domicilio: n.cliente_domicilio,
    localidad: n.cliente_localidad,
    secciones: [
      {
        columnas: [
          { t: "Cant.", n: true, ancho: "50px" },
          { t: "Artículo" },
          { t: "Código", ancho: "70px" },
          { t: "P.U.", n: true },
          { t: "Desc.", n: true },
          { t: "Total", n: true },
        ],
        filas: items.map((i) => [
          cantidadTexto(i.cantidad),
          i.producto,
          i.codigo || "",
          pesosUnitario(i.precio_unitario),
          Number(i.descuento) ? pesos(i.descuento) : "—",
          pesos(i.total),
        ]),
        totales: [["Total:", pesos(n.total)]],
      },
    ],
    observaciones: n.observaciones,
  });
}

// Detalle de una nota de crédito (ventana, igual que el detalle de un pedido)
export default function DetalleNotaCredito({ nota: n, modo, onClose, onCambio }) {
  const { perfil, esAdmin } = useAuth();
  const [confirmando, setConfirmando] = useState(null); // "realizar" | "anular"
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState("");
  const est = ESTADOS[n.estado];

  // Una nota cuyo stock ya volvió al almacén no se anula ni se vuelve a devolver
  const yaDevuelto = retornoHecho(n);

  const puedeRealizar = modo === "caja" && n.estado === "pendiente";
  // Si el stock ya volvió, no se anula: la mercadería está adentro del almacén.
  const puedeAnular =
    modo === "gestion" && n.estado === "pendiente" && !yaDevuelto && (esAdmin || n.creado_por === perfil?.id);

  // Observaciones de Caja: las escribe Caja y quedan guardadas en la nota.
  // Se pueden editar mientras la nota no esté anulada; después quedan de lectura.
  const puedeEscribirCaja = (modo === "caja" || esAdmin) && n.estado !== "anulada";
  const [obsCaja, setObsCaja] = useState(n.observaciones_caja || "");
  const [guardandoObs, setGuardandoObs] = useState(false);
  const [obsGuardada, setObsGuardada] = useState(false);
  const [errorObs, setErrorObs] = useState("");
  const obsSinGuardar = (obsCaja || "").trim() !== (n.observaciones_caja || "").trim();

  // Si la nota se recarga desde la base, el cuadro arranca de nuevo con lo guardado
  useEffect(() => {
    setObsCaja(n.observaciones_caja || "");
    setObsGuardada(false);
    setErrorObs("");
  }, [n.id, n.observaciones_caja]);

  // ---------- Retorno de mercadería al stock de Odoo ----------
  // Lo manda quien recibe la mercadería en el depósito, no Caja.
  // Siempre se revisa primero: la revisión no escribe nada en Odoo.
  const puedeDevolverStock =
    (esAdmin || perfil?.rol === "encargado_expedicion") && n.estado !== "anulada" && !yaDevuelto;
  const [retorno, setRetorno] = useState(null); // respuesta de "revisar" o de "devolver"
  const [retornando, setRetornando] = useState(false);
  const [errorRetorno, setErrorRetorno] = useState("");

  const revisarRetorno = async () => {
    setRetornando(true);
    setErrorRetorno("");
    setRetorno(null);
    const r = await revisarRetornoStock(n.id);
    setRetornando(false);
    if (!r.ok) {
      setErrorRetorno(r.error || "No se pudo revisar el retorno.");
      return;
    }
    if (r.ya_hecho) {
      onCambio(`El stock de la nota #${n.id} ya había vuelto a Odoo (remito ${r.remito}).`);
      return;
    }
    setRetorno(r);
  };

  const confirmarRetorno = async () => {
    setRetornando(true);
    setErrorRetorno("");
    const r = await devolverStockOdoo(n.id);
    setRetornando(false);
    if (!r.ok) {
      setErrorRetorno(r.error || "No se pudo devolver la mercadería.");
      setRetorno(r.lineas ? r : null);
      return;
    }
    onCambio(r.mensaje || `El stock de la nota #${n.id} volvió a Odoo.`);
  };

  const marcarAMano = async () => {
    setRetornando(true);
    setErrorRetorno("");
    try {
      await marcarRetornoManual(n.id, "Se devolvió a mano en Odoo.");
      onCambio(`La nota #${n.id} quedó marcada como ya devuelta en Odoo.`);
    } catch (e) {
      setErrorRetorno(e.message);
      setRetornando(false);
    }
  };

  const pieObsCaja =
    n.observaciones_caja && n.observaciones_caja_at
      ? `${n.observaciones_caja_por_nombre || "Caja"} · ${formatearFechaHora(n.observaciones_caja_at)}`
      : null;

  // Devuelve true si quedó guardado (o si no había nada nuevo que guardar)
  const guardarObs = async ({ avisar = true } = {}) => {
    if (!obsSinGuardar) {
      if (avisar) setObsGuardada(true);
      return true;
    }
    setGuardandoObs(true);
    setErrorObs("");
    try {
      await guardarObservacionesCaja(n.id, obsCaja.trim());
      setObsGuardada(true);
      setGuardandoObs(false);
      if (avisar) onCambio(`Observaciones guardadas en la nota de crédito #${n.id}.`);
      return true;
    } catch (e) {
      setErrorObs(e.message);
      setGuardandoObs(false);
      return false;
    }
  };

  const ejecutar = async () => {
    setProcesando(true);
    setError("");
    try {
      if (confirmando === "realizar") {
        // Lo que Caja escribió recién se guarda antes de cerrar la nota
        if (obsSinGuardar) await guardarObservacionesCaja(n.id, obsCaja.trim());
        await marcarNotaRealizada(n.id);
        onCambio(`Nota de crédito #${n.id} marcada como realizada.`);
      } else {
        await anularNotaCredito(n.id);
        onCambio(`Nota de crédito #${n.id} anulada.`);
      }
    } catch (e) {
      setError(e.message);
      setProcesando(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && !procesando && onClose()}>
      <div className="modal" style={{ maxWidth: 820 }}>
        <div className="modal-header" style={{ borderLeft: `4px solid ${est.color}`, paddingLeft: 18 }}>
          <div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 3 }}>
              Nota de crédito #{n.id} · Pedido #{n.numero_pedido}
            </div>
            <span className="badge" style={{ background: est.bg, color: est.color }}>
              {est.label}
            </span>
          </div>
          <button className="btn-icon" onClick={onClose} disabled={procesando} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)" }}>
              Cliente
            </div>
            <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>{n.cliente}</div>
            {(n.cliente_domicilio || n.cliente_localidad) && (
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                {[n.cliente_domicilio, n.cliente_localidad].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 16 }}>
            <Info label="Cargada" value={`${formatearFechaHora(n.created_at)} · ${n.creado_por_nombre || "—"}`} />
            {n.estado === "realizada" && (
              <Info label="Realizada" value={`${formatearFechaHora(n.realizada_at)} · ${n.realizada_por_nombre || "—"}`} />
            )}
            {n.estado === "anulada" && (
              <Info label="Anulada" value={`${formatearFechaHora(n.anulada_at)} · ${n.anulada_por_nombre || "—"}`} />
            )}
            <Info label="Total a devolver" value={<span style={{ fontSize: 17, fontWeight: 800, color: "var(--primary)" }}>{pesos(n.total)}</span>} />
          </div>

          <BloqueObservaciones texto={n.observaciones} />

          {(puedeEscribirCaja || n.observaciones_caja) && (
            <ObservacionesCaja
              valor={obsCaja}
              onCambio={(v) => {
                setObsCaja(v);
                setObsGuardada(false);
                setErrorObs("");
              }}
              onGuardar={guardarObs}
              guardando={guardandoObs}
              guardado={obsGuardada && !obsSinGuardar}
              error={errorObs}
              pie={pieObsCaja}
              soloLectura={!puedeEscribirCaja}
            />
          )}

          {/* Retorno de mercadería al stock de Odoo */}
          {yaDevuelto ? (
            <div style={{ marginBottom: 14, padding: "11px 13px", borderRadius: 10, border: "1px solid var(--success)", background: "var(--success-bg)" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 800, color: "var(--success)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                <CheckCircle2 size={15} /> La mercadería ya volvió al stock
              </div>
              <div style={{ fontSize: 13, marginTop: 4 }}>
                {n.retorno_picking_id
                  ? `Remito ${n.retorno_picking_nombre || n.retorno_picking_id}`
                  : "Se devolvió a mano en Odoo"}
                {n.retorno_at ? ` · ${formatearFechaHora(n.retorno_at)}` : ""}
                {n.retorno_por_nombre ? ` · ${n.retorno_por_nombre}` : ""}
              </div>
            </div>
          ) : (
            puedeDevolverStock && (
              <div style={{ marginBottom: 14, padding: "11px 13px", borderRadius: 10, border: "1px solid var(--border)", borderLeft: "4px solid var(--primary)" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, fontWeight: 800, color: "var(--primary)", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                  <Undo2 size={15} /> Devolver la mercadería al stock
                </div>
                <p style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 4 }}>
                  Devuelve estos artículos al almacén en Odoo. No hace la nota de crédito: eso lo sigue haciendo Caja.
                </p>

                {n.retorno_error && !retorno && (
                  <div style={{ marginTop: 8, fontSize: 12.5, color: "var(--danger)" }}>
                    <AlertTriangle size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                    El último intento falló: {n.retorno_error}
                  </div>
                )}

                {errorRetorno && (
                  <div style={{ marginTop: 8, padding: "9px 11px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 12.5 }}>
                    {errorRetorno}
                  </div>
                )}

                {retorno && (
                  <div style={{ marginTop: 10 }}>
                    {retorno.devoluciones_previas?.length > 0 && (
                      <div style={{ marginBottom: 8, padding: "9px 11px", borderRadius: 8, background: "var(--warning-bg)", color: "var(--warning)", fontSize: 12.5, fontWeight: 600 }}>
                        <AlertTriangle size={13} style={{ verticalAlign: "-2px", marginRight: 4 }} />
                        Este pedido ya tiene {retorno.devoluciones_previas.length === 1 ? "una devolución" : `${retorno.devoluciones_previas.length} devoluciones`} en Odoo
                        ({retorno.devoluciones_previas.map((d) => d.name).join(", ")}). Si esta mercadería ya volvió,
                        usá «Ya se devolvió a mano» y no mandes otra devolución.
                      </div>
                    )}
                    <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--text-muted)", marginBottom: 5 }}>
                      Qué se va a devolver
                    </div>
                    {retorno.lineas?.map((l, k) => (
                      <div key={k} style={{ fontSize: 12.5, padding: "5px 0", borderBottom: "1px solid var(--border)" }}>
                        <span style={{ fontWeight: 600 }}>{cantidadTexto(l.se_devuelve || 0)}</span> de {cantidadTexto(l.pedida)} · {l.producto}
                        {l.codigo ? <span style={{ color: "var(--text-muted)" }}> ({l.codigo})</span> : null}
                        {l.ya_devuelto > 0 && (
                          <div style={{ color: "var(--warning)", marginTop: 2 }}>
                            Ya se devolvieron {cantidadTexto(l.ya_devuelto)} de este artículo en Odoo · quedan{" "}
                            {cantidadTexto(l.disponible || 0)}
                          </div>
                        )}
                        {l.problema ? (
                          <div style={{ color: "var(--danger)", marginTop: 2 }}>{l.problema}</div>
                        ) : l.entregas?.length ? (
                          <div style={{ color: "var(--text-muted)", marginTop: 2 }}>Desde {l.entregas.join(", ")}</div>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", gap: 9, marginTop: 11, flexWrap: "wrap" }}>
                  {!retorno ? (
                    <button className="btn btn-ghost" onClick={revisarRetorno} disabled={retornando || procesando}>
                      {retornando ? <span className="spinner" /> : <Undo2 size={15} />} Revisar qué se devolvería
                    </button>
                  ) : (
                    <>
                      <button className="btn btn-ghost" onClick={() => { setRetorno(null); setErrorRetorno(""); }} disabled={retornando}>
                        Volver
                      </button>
                      {retorno.puede_devolver && (
                        <button className="btn btn-primary" onClick={confirmarRetorno} disabled={retornando || procesando}>
                          {retornando ? <span className="spinner" /> : <PackageCheck size={15} />} Devolver a stock en Odoo
                        </button>
                      )}
                      <button
                        className="btn btn-ghost"
                        onClick={marcarAMano}
                        disabled={retornando || procesando}
                        title="No toca Odoo: solo deja registrado que la devolución ya se hizo, para que la app no vuelva a ofrecerla"
                        style={{ marginLeft: "auto" }}
                      >
                        <CheckCircle2 size={15} /> Ya se devolvió a mano
                      </button>
                    </>
                  )}
                </div>
              </div>
            )
          )}

          <TablaItems items={n.items} total={n.total} />

          {error && (
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 }}>
              {error}
            </div>
          )}

          {confirmando && (
            <div style={{ marginTop: 14, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--warning)", background: "var(--warning-bg)", fontSize: 13 }}>
              <strong>
                {confirmando === "realizar"
                  ? `¿Ya hiciste la nota de crédito de ${pesos(n.total)} en Odoo?`
                  : "¿Anular esta nota de crédito?"}
              </strong>
              <div style={{ marginTop: 3 }}>
                {confirmando === "realizar"
                  ? `Queda registrada como realizada y sale de pendientes.${obsSinGuardar ? " También se guardan las observaciones que acabás de escribir." : ""}`
                  : "Caja deja de verla y sus cantidades vuelven a quedar disponibles para devolver."}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer">
          {confirmando ? (
            <>
              <button className="btn btn-ghost" onClick={() => setConfirmando(null)} disabled={procesando}>
                Volver
              </button>
              <button
                className={confirmando === "realizar" ? "btn btn-success" : "btn btn-primary"}
                onClick={ejecutar}
                disabled={procesando}
              >
                {procesando ? <span className="spinner" /> : null}
                {confirmando === "realizar" ? "Sí, está realizada" : "Sí, anular"}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-ghost" onClick={onClose}>
                Cerrar
              </button>
              <button className="btn btn-ghost" onClick={() => imprimirNotaCredito(n)}>
                <Printer size={15} /> Imprimir
              </button>
              {puedeAnular && (
                <button className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={() => setConfirmando("anular")}>
                  <X size={15} /> Anular
                </button>
              )}
              {puedeRealizar && (
                <button className="btn btn-success" onClick={() => setConfirmando("realizar")}>
                  <Check size={15} /> Marcar como realizada
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
