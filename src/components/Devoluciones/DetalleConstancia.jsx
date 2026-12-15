import { useState } from "react";
import { Check, Printer, X } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { formatearFechaHora } from "../../utils/helpers";
import {
  anularConstancia,
  cantidadTexto,
  guardarObservacionesConstancia,
  marcarConstanciaRealizada,
} from "../../lib/notasCredito";
import { imprimirComprobante } from "../../lib/imprimir";
import { ObservacionesEditables } from "./Observaciones";

// Cambios, pendientes de entrega y devoluciones rechazadas:
// detalle, impresión, «realizado» (cambios y pendientes de entrega) y anulación

export const TIPOS_CONSTANCIA = {
  cambio: { titulo: "ORDEN DE CAMBIO", archivo: "orden_de_cambio", nombre: "Cambio", nombrePlural: "cambios", o: "o" },
  pendiente_entrega: {
    titulo: "PENDIENTE DE ENTREGA",
    archivo: "pendiente_de_entrega",
    nombre: "Pendiente de entrega",
    nombrePlural: "pendientes de entrega",
    o: "o",
    labelRealizada: "Entregado",
  },
  rechazada: {
    titulo: "DEVOLUCIÓN RECHAZADA",
    archivo: "devolucion_rechazada",
    nombre: "Devolución rechazada",
    nombrePlural: "devoluciones rechazadas",
    o: "a",
  },
};

// "lleva" solo queda por los primeros cambios de prueba (antes se cargaba lo que se llevaba)
export const SENTIDOS = {
  vuelve: "Mercadería que se cambia",
  lleva: "Se lleva el cliente",
  rechazado: "Artículos rechazados",
  entregar: "Mercadería pendiente de entrega",
};

const COLORES = {
  pendiente: { color: "var(--warning)", bg: "var(--warning-bg)" },
  realizada: { color: "var(--success)", bg: "var(--success-bg)" },
  registrada: { color: "var(--danger)", bg: "var(--danger-bg)" },
  anulada: { color: "var(--text-muted)", bg: "var(--surface-container)" },
};

// Nombre del estado según el tipo: «Realizado» (cambio), «Rechazada» (registrada), etc.
export function estadoConstancia(c) {
  const o = TIPOS_CONSTANCIA[c.tipo]?.o || "a";
  const label =
    c.estado === "pendiente"
      ? "Pendiente"
      : c.estado === "realizada"
        ? TIPOS_CONSTANCIA[c.tipo]?.labelRealizada || `Realizad${o}`
        : c.estado === "anulada"
          ? `Anulad${o}`
          : c.tipo === "rechazada"
            ? "Rechazada"
            : "Registrado";
  // Para el sello impreso: una rechazada vigente va en rojo
  const clase = c.estado === "registrada" ? (c.tipo === "rechazada" ? "rechazada" : "realizada") : c.estado;
  return { label, clase, ...(COLORES[c.estado] || COLORES.registrada) };
}

export function gruposDeItems(items) {
  return Object.keys(SENTIDOS)
    .map((s) => ({ sentido: s, titulo: SENTIDOS[s], items: (items || []).filter((i) => i.sentido === s) }))
    .filter((g) => g.items.length > 0);
}

export function imprimirConstancia(c) {
  const tipo = TIPOS_CONSTANCIA[c.tipo];
  const grupos = gruposDeItems(c.items);
  const est = estadoConstancia(c);
  imprimirComprobante({
    titulo: tipo.titulo,
    archivo: tipo.archivo,
    numero: c.id,
    // El sello solo se imprime si la constancia está anulada: el comprobante que se
    // entrega al cliente no debe mostrar «Pendiente» ni «Realizado».
    estado: c.estado === "anulada" ? { texto: est.label, clase: "anulada" } : null,
    fecha: c.created_at,
    pedido: c.numero_pedido,
    cliente: c.cliente,
    domicilio: c.cliente_domicilio,
    localidad: c.cliente_localidad,
    secciones: grupos.map((g) => ({
      titulo: grupos.length > 1 ? g.titulo : "",
      columnas: [{ t: "Cant.", n: true, ancho: "60px" }, { t: "Artículo" }, { t: "Código", ancho: "110px" }],
      filas: g.items.map((i) => [cantidadTexto(i.cantidad), i.producto, i.codigo || ""]),
    })),
    observaciones: c.observaciones,
    // Rechazada: renglón «Responsable» para completar a mano, firma del cliente y del responsable.
    // Cambio pendiente: firma y aclaración del cliente.
    responsable: c.tipo === "rechazada",
    firmas:
      c.tipo === "rechazada"
        ? ["Firma y aclaración del cliente", "Firma del responsable"]
        : (c.tipo === "cambio" || c.tipo === "pendiente_entrega") && c.estado === "pendiente"
          ? ["Firma y aclaración"]
          : [],
  });
}

const etiqueta = {
  fontSize: 10.5,
  fontWeight: 700,
  textTransform: "uppercase",
  letterSpacing: "0.05em",
  color: "var(--text-muted)",
};

const CSS = `
.dc-scroll { overflow-x: auto; border: 1px solid var(--border); border-radius: 10px; }
.dc-t { width: 100%; border-collapse: collapse; font-size: 13px; }
.dc-t th { text-align: left; font-size: 10.5px; font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; padding: 9px 10px; background: var(--surface-container); border-bottom: 1px solid var(--border); }
.dc-t td { padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
.dc-t tbody tr:last-child td { border-bottom: none; }
.dc-t .n { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; width: 70px; }
`;

export function TablaArticulos({ items }) {
  return (
    <div className="dc-scroll">
      <style>{CSS}</style>
      <table className="dc-t">
        <thead>
          <tr>
            <th className="n">Cant.</th>
            <th>Artículo</th>
            <th>Código</th>
          </tr>
        </thead>
        <tbody>
          {items.map((i, k) => (
            <tr key={i.id || k}>
              <td className="n">{cantidadTexto(i.cantidad)}</td>
              <td>{i.producto}</td>
              <td style={{ color: "var(--text-muted)" }}>{i.codigo || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Dato({ titulo, children }) {
  return (
    <div>
      <div style={etiqueta}>{titulo}</div>
      <div style={{ fontWeight: 600, marginTop: 2 }}>{children}</div>
    </div>
  );
}

export default function DetalleConstancia({ constancia: c, onClose, onCambio, onActualizar }) {
  const { perfil, esAdmin } = useAuth();
  const [confirmando, setConfirmando] = useState(null); // "realizar" | "anular"
  const [procesando, setProcesando] = useState(false);
  const [error, setError] = useState("");
  const tipo = TIPOS_CONSTANCIA[c.tipo];
  const est = estadoConstancia(c);
  const grupos = gruposDeItems(c.items);
  const vigente = c.estado === "registrada" || c.estado === "pendiente";
  const puedeAnular = vigente && (esAdmin || c.creado_por === perfil?.id);
  const puedeRealizar = (c.tipo === "cambio" || c.tipo === "pendiente_entrega") && c.estado === "pendiente";
  const esEntrega = c.tipo === "pendiente_entrega";

  // Observaciones: se corrigen acá mismo. Pasa seguido que la constancia se carga
  // sin la observación, o que hay que cambiarla después.
  // Una anulada no se toca: es un registro cerrado.
  const puedeEditarObs =
    (esAdmin || perfil?.rol === "encargado_expedicion") && c.estado !== "anulada";
  const [obs, setObs] = useState(c.observaciones || "");
  const [guardandoObs, setGuardandoObs] = useState(false);
  const [obsGuardada, setObsGuardada] = useState(false);
  const [errorObs, setErrorObs] = useState("");
  // De quién fue la última edición. Importa porque la constancia se imprime y la
  // firma el cliente: si el texto cambia después, tiene que poder verse.
  const [pieObs, setPieObs] = useState(
    c.observaciones_at
      ? `Editada ${formatearFechaHora(c.observaciones_at)}${c.observaciones_por_nombre ? ` · ${c.observaciones_por_nombre}` : ""}`
      : null,
  );

  const guardarObs = async () => {
    setGuardandoObs(true);
    setErrorObs("");
    setObsGuardada(false);
    try {
      await guardarObservacionesConstancia(c.id, obs);
      setObsGuardada(true);
      setPieObs(
        obs.trim()
          ? `Editada recién${perfil?.nombre ? ` · ${perfil.nombre}` : ""}`
          : null,
      );
      // Refresca la lista de atrás sin cerrar el detalle
      onActualizar?.();
    } catch (e) {
      setErrorObs(e.message);
    } finally {
      setGuardandoObs(false);
    }
  };

  const ejecutar = async () => {
    setProcesando(true);
    setError("");
    try {
      if (confirmando === "realizar") {
        await marcarConstanciaRealizada(c.id);
        onCambio(`${tipo.nombre} #${c.id} marcad${tipo.o} como ${esEntrega ? "entregad" : "realizad"}${tipo.o}.`);
      } else {
        await anularConstancia(c.id);
        onCambio(`${tipo.nombre} #${c.id} anulad${tipo.o}.`);
      }
    } catch (e) {
      setError(e.message);
      setProcesando(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && !procesando && onClose()}>
      <div className="modal" style={{ maxWidth: 760 }}>
        <div className="modal-header" style={{ borderLeft: `4px solid ${est.color}`, paddingLeft: 18 }}>
          <div>
            <div style={{ ...etiqueta, fontSize: 11, marginBottom: 3 }}>
              {tipo.nombre} #{c.id}
              {c.numero_pedido ? ` · Pedido #${c.numero_pedido}` : ""}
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
            <div style={etiqueta}>Cliente</div>
            <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>{c.cliente}</div>
            {(c.cliente_domicilio || c.cliente_localidad) && (
              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                {[c.cliente_domicilio, c.cliente_localidad].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>

          <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginBottom: 14, fontSize: 13.5 }}>
            <Dato titulo={`Cargad${tipo.o}`}>{`${formatearFechaHora(c.created_at)} · ${c.creado_por_nombre || "—"}`}</Dato>
            {c.estado === "realizada" && (
              <Dato titulo={`Realizad${tipo.o}`}>{`${formatearFechaHora(c.realizada_at)} · ${c.realizada_por_nombre || "—"}`}</Dato>
            )}
            {c.estado === "anulada" && (
              <Dato titulo={`Anulad${tipo.o}`}>{`${formatearFechaHora(c.anulada_at)} · ${c.anulada_por_nombre || "—"}`}</Dato>
            )}
          </div>

          <ObservacionesEditables
            valor={obs}
            onCambio={(v) => {
              setObs(v);
              setObsGuardada(false);
            }}
            onGuardar={guardarObs}
            guardando={guardandoObs}
            guardado={obsGuardada}
            error={errorObs}
            pie={pieObs}
            soloLectura={!puedeEditarObs}
            placeholder="Cualquier aclaración sobre este registro"
          />

          {grupos.map((g) => (
            <div key={g.sentido} style={{ marginBottom: 14 }}>
              {grupos.length > 1 && <div style={{ ...etiqueta, marginBottom: 6 }}>{g.titulo}</div>}
              <TablaArticulos items={g.items} />
            </div>
          ))}

          {error && (
            <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 }}>
              {error}
            </div>
          )}
          {confirmando && (
            <div style={{ marginTop: 14, padding: "12px 14px", borderRadius: 10, border: "1px solid var(--warning)", background: "var(--warning-bg)", fontSize: 13 }}>
              <strong>
                {confirmando === "realizar"
                  ? esEntrega
                    ? "¿Ya se entregó la mercadería?"
                    : "¿Ya se hizo el cambio?"
                  : "¿Anular este registro?"}
              </strong>
              <div style={{ marginTop: 3 }}>
                {confirmando === "realizar"
                  ? `Queda registrado como ${esEntrega ? "entregado" : "realizado"}, con tu nombre y la hora.`
                  : "Queda guardado como anulado y deja de figurar entre los vigentes."}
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
              <button className={confirmando === "realizar" ? "btn btn-success" : "btn btn-primary"} onClick={ejecutar} disabled={procesando}>
                {procesando ? <span className="spinner" /> : null}
                {confirmando === "realizar" ? (esEntrega ? "Sí, se entregó" : "Sí, se realizó") : "Sí, anular"}
              </button>
            </>
          ) : (
            <>
              <button className="btn btn-ghost" onClick={onClose}>
                Cerrar
              </button>
              {puedeAnular && (
                <button className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={() => setConfirmando("anular")}>
                  <X size={15} /> Anular
                </button>
              )}
              <button className="btn btn-ghost" onClick={() => imprimirConstancia(c)}>
                <Printer size={15} /> Imprimir
              </button>
              {puedeRealizar && (
                <button className="btn btn-success" onClick={() => setConfirmando("realizar")}>
                  <Check size={15} /> {esEntrega ? "Marcar como entregado" : "Marcar como realizado"}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
