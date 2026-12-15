import { useEffect, useState } from "react";
import { Check, CheckCircle2, Printer, X } from "lucide-react";
import { imprimirComprobante } from "../../lib/imprimir";
import { ObservacionesCaja, ObservacionesEditables } from "./Observaciones";
import { useAuth } from "../../contexts/AuthContext";
import { formatearFechaHora } from "../../utils/helpers";
import {
  anularNotaCredito,
  cantidadTexto,
  guardarObservacionesCaja,
  guardarObservacionesNota,
  marcarNotaRealizada,
  marcarRetornoManual,
  retornoHecho,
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
export default function DetalleNotaCredito({ nota: n, modo, onClose, onCambio, onActualizar }) {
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

  // Observaciones de la nota: las de quien la cargó. Se corrigen acá mismo,
  // porque pasa seguido que la nota se carga sin la observación o hay que
  // cambiarla. Una anulada no se toca: es un registro cerrado.
  // Son distintas de las de Caja, más abajo: cada cuadro tiene su dueño.
  const puedeEditarObsNota =
    (esAdmin || perfil?.rol === "encargado_expedicion") && n.estado !== "anulada";
  const [obsNota, setObsNota] = useState(n.observaciones || "");
  const [guardandoObsNota, setGuardandoObsNota] = useState(false);
  const [obsNotaGuardada, setObsNotaGuardada] = useState(false);
  const [errorObsNota, setErrorObsNota] = useState("");
  // De quién fue la última edición: la nota se imprime, así que si el texto
  // cambia después tiene que poder verse quién lo cambió.
  const [pieObsNota, setPieObsNota] = useState(
    n.observaciones_at
      ? `Editada ${formatearFechaHora(n.observaciones_at)}${n.observaciones_por_nombre ? ` · ${n.observaciones_por_nombre}` : ""}`
      : null,
  );

  useEffect(() => {
    setObsNota(n.observaciones || "");
    setObsNotaGuardada(false);
    setErrorObsNota("");
  }, [n.id, n.observaciones]);

  const guardarObsNota = async () => {
    setGuardandoObsNota(true);
    setErrorObsNota("");
    setObsNotaGuardada(false);
    try {
      await guardarObservacionesNota(n.id, obsNota);
      setObsNotaGuardada(true);
      setPieObsNota(
        obsNota.trim() ? `Editada recién${perfil?.nombre ? ` · ${perfil.nombre}` : ""}` : null,
      );
      onActualizar?.();
    } catch (e) {
      setErrorObsNota(e.message);
    } finally {
      setGuardandoObsNota(false);
    }
  };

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
  // La devolución se hace a mano en Odoo; acá solo se tilda que ya quedó validada.
  const puedeDevolverStock =
    (esAdmin || perfil?.rol === "encargado_expedicion") && n.estado !== "anulada" && !yaDevuelto;
  const [retornando, setRetornando] = useState(false);
  const [errorRetorno, setErrorRetorno] = useState("");

  const validarEnOdoo = async () => {
    setRetornando(true);
    setErrorRetorno("");
    try {
      await marcarRetornoManual(n.id, "Retorno validado a mano en Odoo.");
      onCambio(`La nota #${n.id} quedó tildada como validada en Odoo.`);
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
      // Refresca la lista de atrás sin cerrar el detalle. El cuadro ya avisa
      // «Guardado» por su cuenta.
      if (avisar) onActualizar?.();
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

          <ObservacionesEditables
            valor={obsNota}
            onCambio={(v) => {
              setObsNota(v);
              setObsNotaGuardada(false);
            }}
            onGuardar={guardarObsNota}
            guardando={guardandoObsNota}
            guardado={obsNotaGuardada}
            error={errorObsNota}
            pie={pieObsNota}
            soloLectura={!puedeEditarObsNota}
            placeholder="Cualquier aclaración sobre esta nota de crédito"
          />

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

          <TablaItems items={n.items} total={n.total} />

          {(error || errorRetorno) && (
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 }}>
              {error || errorRetorno}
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
              {yaDevuelto ? (
                <span
                  title={`Validado en Odoo${n.retorno_at ? ` · ${formatearFechaHora(n.retorno_at)}` : ""}${
                    n.retorno_por_nombre ? ` · ${n.retorno_por_nombre}` : ""
                  }`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 6,
                    padding: "9px 15px",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid var(--success)",
                    background: "var(--success-bg)",
                    color: "var(--success)",
                    fontFamily: "'Montserrat', sans-serif",
                    fontSize: 13,
                    fontWeight: 700,
                    whiteSpace: "nowrap",
                  }}
                >
                  <CheckCircle2 size={15} /> Validado en Odoo
                </span>
              ) : (
                puedeDevolverStock && (
                  <button className="btn btn-primary" onClick={validarEnOdoo} disabled={retornando || procesando}>
                    {retornando ? <span className="spinner" /> : <CheckCircle2 size={15} />} Validado en Odoo
                  </button>
                )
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
