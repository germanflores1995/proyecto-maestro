import { useState } from "react";
import { X, Search, Check } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../contexts/AuthContext";
import { ESTADOS, ESTADOS_VENDEDOR } from "../../utils/constants";
import { buscarPedidosOdoo } from "../../lib/odoo";
import { horariosDisponibles, diaDeRetiro } from "../../utils/horarios";
import { useCuentasPendientes } from "../../hooks/useCuentasPendientes";
import { LISTAS, cuentaDelCliente } from "../../lib/cuentasPendientes";

const TZ = "America/Argentina/Buenos_Aires";
const MAX_GRUPO = 10; // máximo de pedidos que se cargan juntos

function formatearMonto(n) {
  return (
    "$" +
    Number(n || 0).toLocaleString("es-AR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

const ESTADOS_ODOO = {
  draft: "Presupuesto",
  sent: "Presupuesto enviado",
  sale: "Pedido de venta",
  sale_control: "Control de venta",
  in_deposit: "En depósito",
  sold: "Vendido",
  done: "Bloqueado",
  cancel: "Cancelado",
};

// "FORTIS SRL - [FORTIS SRL]" -> "FORTIS SRL"
function limpiarCliente(nombre) {
  if (!nombre) return "";
  const i = nombre.indexOf(" - [");
  return (i > 0 ? nombre.slice(0, i) : nombre).trim();
}

// Pedidos ya cargados en la app (de cualquier usuario y en cualquier estado, menos cancelados).
// Devuelve un mapa por número de pedido y otro por id de Odoo: { estado, cargado_por }.
async function consultarYaCargados(numeros, ids) {
  const porNumero = new Map();
  const porId = new Map();
  const { data, error } = await supabase.rpc("pedidos_ya_cargados", {
    p_numeros: numeros,
    p_odoo_ids: ids,
  });
  if (!error) {
    (data || []).forEach((d) => {
      const info = { estado: d.estado, cargado_por: d.cargado_por, numero_pedido: d.numero_pedido };
      porNumero.set(d.numero_pedido, info);
      if (d.odoo_id) porId.set(d.odoo_id, info);
    });
    return { porNumero, porId };
  }
  // Si la consulta nueva todavía no está instalada, se usa la de antes (solo lo que el usuario ve)
  console.warn("pedidos_ya_cargados no disponible:", error.message);
  if (numeros.length) {
    const { data: d1 } = await supabase
      .from("pedidos")
      .select("numero_pedido, estado, odoo_id")
      .in("numero_pedido", numeros)
      .neq("estado", "cancelado");
    (d1 || []).forEach((d) => porNumero.set(d.numero_pedido, { estado: d.estado, numero_pedido: d.numero_pedido }));
  }
  if (ids.length) {
    const { data: d2 } = await supabase
      .from("pedidos")
      .select("numero_pedido, estado, odoo_id")
      .in("odoo_id", ids)
      .neq("estado", "cancelado");
    (d2 || []).forEach((d) => porId.set(d.odoo_id, { estado: d.estado, numero_pedido: d.numero_pedido }));
  }
  return { porNumero, porId };
}

// "Entregado, por Juan"
function detalleCargado(info) {
  const estado = ESTADOS[info?.estado]?.label || info?.estado;
  return [estado, info?.cargado_por ? `por ${info.cargado_por}` : null].filter(Boolean).join(", ");
}
// "Ya cargado (Entregado, por Juan)"
function textoYaCargado(info) {
  const d = detalleCargado(info);
  return d ? `Ya cargado (${d})` : "Ya cargado";
}

// Fecha de hoy en Argentina, "AAAA-MM-DD"
const hoyArgentina = () => new Date().toLocaleDateString("en-CA", { timeZone: TZ });

function fechaCorta(fecha) {
  if (!fecha) return "";
  return new Date(fecha).toLocaleDateString("es-AR", {
    timeZone: TZ,
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
  });
}

export default function FormularioPedido({ onClose, onSuccess }) {
  const { perfil, puedeGestionarPedidos, esAdmin } = useAuth();
  const { indice: indiceCuentas } = useCuentasPendientes();

  // Carga como excepción (solo administrador): pedidos ya vendidos que entran directo como entregados
  const [preguntaCuenta, setPreguntaCuenta] = useState(false);
  const [excepcion, setExcepcion] = useState(false);
  const [fechaEntrega, setFechaEntrega] = useState(hoyArgentina);
  const [motivoExcepcion, setMotivoExcepcion] = useState("");

  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState(null); // null = todavía no buscó
  const [hayMas, setHayMas] = useState(false);
  const [seleccionado, setSeleccionado] = useState(null);
  // Carga en grupo: 2 o más pedidos del mismo cliente (con un solo pedido se usa «seleccionado», como siempre)
  const [elegidos, setElegidos] = useState([]);
  const [marcados, setMarcados] = useState([]); // casillas tildadas en el listado
  const [progreso, setProgreso] = useState(null);
  const [comentarioOdoo, setComentarioOdoo] = useState("");
  const [mostrarResultados, setMostrarResultados] = useState(false);

  const [estado, setEstado] = useState("viene_hoy");
  const [pago, setPago] = useState("solo_retira");
  const [observaciones, setObservaciones] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [horaDesde, setHoraDesde] = useState(null);

  // Mismos estados, orden y restricciones que "Cambiar estado" del detalle del pedido:
  // Ventas elige entre los suyos; Expedición/admin, todos menos entregado, cancelado y
  // listo para entregar (ese pide ubicación y bultos, y se hace desde el detalle).
  const estadosDisponibles = (
    puedeGestionarPedidos
      ? Object.keys(ESTADOS).filter(
          (k) => !["entregado", "cancelado", "listo_para_entregar"].includes(k),
        )
      : ESTADOS_VENDEDOR
  ).filter((k) => ESTADOS[k]);
  const horarios = horariosDisponibles(estado);

  const buscarPedido = async () => {
    const q = texto.trim();
    if (!q) {
      setError("Escribí un número de pedido o el nombre de un cliente.");
      return;
    }
    setError("");
    setBuscando(true);
    setSeleccionado(null);
    setElegidos([]);
    setMarcados([]);
    setResultados(null);

    const res = await buscarPedidosOdoo(q, { excepcion });
    if (!res || res.error || !res.resultados) {
      setError(res?.error || "No se pudo consultar Odoo.");
      setBuscando(false);
      return;
    }

    // Marcar los que ya están cargados en la app, por cualquier usuario y en cualquier estado
    // (menos cancelados), por número o por id interno de Odoo (así también se detecta
    // un pedido cargado con su nombre anterior)
    const numeros = res.resultados.map((r) => r.numero_pedido);
    const ids = res.resultados.map((r) => r.odoo_id).filter(Boolean);
    const { porNumero, porId } = await consultarYaCargados(numeros, ids);

    const lista = res.resultados.map((r) => {
      const info = porNumero.get(r.numero_pedido) || (r.odoo_id ? porId.get(r.odoo_id) : null);
      return { ...r, yaCargado: !!info, infoCargado: info || null };
    });
    setResultados(lista);
    setHayMas(!!res.hay_mas);

    setMostrarResultados(true);
    setBuscando(false);
  };

  // Al elegir un pedido, el comentario de Odoo se precarga en "Observaciones"
  // (si el vendedor ya escribió algo propio, no se pisa).
  const elegirPedido = (r) => {
    const nuevo = (r.comentario || "").trim();
    setObservaciones((prev) =>
      prev.trim() === "" || prev === comentarioOdoo ? nuevo : prev,
    );
    setComentarioOdoo(nuevo);
    setSeleccionado(r);
  };

  // Abre el listado con lo que ya estaba elegido tildado
  const abrirListado = () => {
    setMarcados(elegidos.length > 0 ? elegidos : seleccionado ? [seleccionado] : []);
    setMostrarResultados(true);
  };

  const alternarMarca = (r) =>
    setMarcados((prev) =>
      prev.some((m) => m.numero_pedido === r.numero_pedido)
        ? prev.filter((m) => m.numero_pedido !== r.numero_pedido)
        : prev.length >= MAX_GRUPO
          ? prev
          : [...prev, r],
    );

  // Aceptar en el listado: con un pedido tildado funciona como siempre; con varios, carga en grupo
  const aceptarMarcados = () => {
    if (marcados.length === 0) return;
    if (marcados.length === 1) {
      setElegidos([]);
      elegirPedido(marcados[0]);
    } else {
      setSeleccionado(null);
      setElegidos(marcados);
    }
    setMostrarResultados(false);
  };

  // Guarda UN pedido (el mismo paso para la carga de a uno y para la carga en grupo)
  const guardarUno = async (r, obs) => {
    // No se puede cargar dos veces el mismo pedido (de ningún usuario, en ningún estado salvo cancelado)
    const { porNumero, porId } = await consultarYaCargados([r.numero_pedido], r.odoo_id ? [r.odoo_id] : []);
    const existente = porNumero.get(r.numero_pedido) || (r.odoo_id ? porId.get(r.odoo_id) : null);
    if (existente) {
      throw new Error(
        `El pedido #${existente.numero_pedido || r.numero_pedido} ya está cargado (${detalleCargado(existente)}). ` +
          "Modificá su estado en vez de cargarlo de nuevo.",
      );
    }

    // Excepción: entra directo como entregado, en la fecha elegida (va a la planilla de ese día)
    const motivo = motivoExcepcion.trim();
    const entregadoAt =
      fechaEntrega === hoyArgentina() ? new Date().toISOString() : `${fechaEntrega}T12:00:00-03:00`;
    const datosExcepcion = excepcion
      ? {
          estado: "entregado",
          activo: false,
          entregado_at: entregadoAt,
          pago: "solo_retira",
          hora_desde: null,
          hora_desde_dia: null,
          excepcion: true,
          excepcion_motivo: motivo,
        }
      : {};

    const { data, error: errPedido } = await supabase
      .from("pedidos")
      .insert({
        numero_pedido: r.numero_pedido,
        cliente_nombre: r.cliente,
        // Id del cliente en Odoo: con esto Expedición reconoce al cliente en
        // «Cuentas pendientes» aunque el nombre esté escrito distinto
        cliente_odoo_id: r.cliente_odoo_id ?? null,
        vendedor_id: perfil.id,
        estado,
        pago,
        facturado: false, // ya no se pide en pantalla; la columna de la base no se toca
        observaciones: obs,
        hora_desde: horarios.aplica ? horaDesde : null,
        hora_desde_dia: horarios.aplica && horaDesde ? diaDeRetiro(estado) : null,
        monto: Number(r.monto),
        // Id interno de Odoo: reconoce el pedido aunque después le cambien el nombre
        odoo_id: r.odoo_id || null,
        ...datosExcepcion,
      })
      .select()
      .single();

    if (errPedido) {
      // La base no deja repetir el pedido (por ejemplo, si otro usuario lo cargó recién)
      if (errPedido.code === "23505") {
        throw new Error(`El pedido #${r.numero_pedido} ya está cargado en la app. Modificá su estado en vez de cargarlo de nuevo.`);
      }
      throw errPedido;
    }

    // Si este pedido había sido cargado antes y cancelado, se borra el cancelado y queda este
    const { error: errCancelados } = await supabase.rpc("borrar_cancelados_de", {
      p_numero: r.numero_pedido,
      p_odoo_id: r.odoo_id || null,
    });
    if (errCancelados) console.warn("No se pudo borrar el pedido cancelado anterior:", errCancelados.message);

    await supabase.from("historial_pedidos").insert({
      pedido_id: data.id,
      usuario_id: perfil.id,
      estado_anterior: null,
      estado_nuevo: excepcion ? "entregado" : estado,
      descripcion: excepcion
        ? `Cargado como EXCEPCIÓN por ${perfil.nombre}. Motivo: ${motivo}`
        : `Pedido cargado por ${perfil.nombre}`,
    });

    // Excepción: vendedor de Odoo, igual que al entregar un pedido normal (si falla, el pedido queda cargado igual)
    if (excepcion) {
      try {
        const { data: vend } = await supabase.functions.invoke("obtener-vendedor-odoo", {
          body: { numeros: [r.numero_pedido] },
        });
        const nombreOdoo = vend?.vendedores?.[r.numero_pedido];
        if (nombreOdoo) await supabase.from("pedidos").update({ vendedor_odoo: nombreOdoo }).eq("id", data.id);
      } catch (e) {
        console.warn("No se pudo traer el vendedor de Odoo:", e);
      }
    }
  };

  // Antes de guardar como excepción: motivo y fecha
  const validarExcepcion = () => {
    if (!excepcion) return true;
    if (!motivoExcepcion.trim()) {
      setError("Escribí el motivo de la excepción.");
      return false;
    }
    if (!fechaEntrega || fechaEntrega > hoyArgentina()) {
      setError("Elegí una fecha de entrega válida (hoy o anterior).");
      return false;
    }
    return true;
  };

  const cambiarExcepcion = (valor) => {
    setExcepcion(valor);
    setSeleccionado(null);
    setElegidos([]);
    setMarcados([]);
    setResultados(null);
    setError("");
  };

  // Carga en grupo: de a uno, como si se hubieran cargado por separado.
  // Si uno falla, los demás se cargan igual y el que falló queda elegido para reintentar.
  const guardarGrupo = async () => {
    setError("");
    setLoading(true);
    const total = elegidos.length;
    const fallidos = [];
    let cargados = 0;
    for (let i = 0; i < total; i++) {
      const r = elegidos[i];
      setProgreso({ hecho: i, total });
      try {
        // Cada pedido lleva su propio comentario de Odoo como observación (lo ve Expedición)
        await guardarUno(r, (r.comentario || "").trim() || null);
        cargados++;
      } catch (err) {
        fallidos.push({ r, motivo: err?.message || "error al guardar" });
      }
    }
    setProgreso(null);
    setLoading(false);
    if (cargados > 0) onSuccess?.();
    if (fallidos.length === 0) {
      onClose();
      return;
    }
    const restantes = fallidos.map((f) => f.r);
    if (restantes.length === 1) {
      setElegidos([]);
      elegirPedido(restantes[0]);
    } else {
      setElegidos(restantes);
    }
    setError(
      `Se cargaron ${cargados} de ${total}. No se pudo cargar: ${fallidos
        .map((f) => `#${f.r.numero_pedido} (${f.motivo})`)
        .join("; ")}. Quedaron elegidos para reintentar.`,
    );
  };

  // Clientes con cuenta pendiente entre los pedidos elegidos. Se avisa UNA vez,
  // antes de cargar: después el pedido ya está en la cola de Expedición.
  const pedidosAcargar = elegidos.length > 1 ? elegidos : seleccionado ? [seleccionado] : [];
  const conCuenta = pedidosAcargar
    .map((r) => ({ pedido: r, cuenta: cuentaDelCliente(r, indiceCuentas) }))
    .filter((x) => x.cuenta);

  // El guardado de verdad, sin la pregunta de cuenta pendiente delante
  const ejecutarGuardado = async () => {
    if (elegidos.length > 1) {
      await guardarGrupo();
      return;
    }
    if (!seleccionado) {
      setError("Buscá y elegí un pedido de Odoo primero.");
      return;
    }

    setError("");
    setLoading(true);
    try {
      await guardarUno(seleccionado, observaciones.trim() || null);
      onSuccess?.();
      onClose();
    } catch (err) {
      setError(err.message || "Error al guardar el pedido.");
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!validarExcepcion()) return;
    // Cliente con cuenta pendiente: se pregunta una vez, antes de cargar
    if (conCuenta.length) {
      setPreguntaCuenta(true);
      return;
    }
    await ejecutarGuardado();
  };


  const popup = mostrarResultados && resultados !== null && (
    <div
      onClick={(e) => e.target === e.currentTarget && setMostrarResultados(false)}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(0,0,0,0.45)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 560,
          maxHeight: "80vh",
          display: "flex",
          flexDirection: "column",
          background: "var(--surface, #fff)",
          borderRadius: 14,
          boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "14px 16px",
            borderBottom: "1px solid var(--border)",
          }}
        >
          <div>
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              Resultados de la búsqueda
            </div>
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
              {resultados.length === 0
                ? "Sin coincidencias"
                : `${resultados.length} ${resultados.length === 1 ? "pedido" : "pedidos"} · tildá uno o varios del mismo cliente`}
            </div>
          </div>
          <button className="btn-icon" onClick={() => setMostrarResultados(false)}>
            <X size={18} />
          </button>
        </div>
        <div style={{ overflowY: "auto", flex: 1 }}>
          {resultados.length === 0 ? (
            <div
              style={{
                padding: 24,
                textAlign: "center",
                fontSize: 13,
                color: "var(--text-secondary)",
              }}
            >
              No se encontraron pedidos. Probá con otros dígitos o con más
              letras del nombre.
            </div>
          ) : (
            resultados.map((r, i) => {
              const bloqueado = r.cargable === false;
              const marcado = marcados.some((m) => m.numero_pedido === r.numero_pedido);
              const otroCliente = !marcado && marcados.length > 0 && marcados[0].cliente !== r.cliente;
              const lleno = !marcado && marcados.length >= MAX_GRUPO;
              const deshabilitado = bloqueado || r.yaCargado || otroCliente || lleno;
              let motivo = "";
              if (r.yaCargado) motivo = textoYaCargado(r.infoCargado);
              else if (bloqueado)
                motivo = `${ESTADOS_ODOO[r.estado_odoo] || r.estado_odoo} en Odoo`;
              else if (otroCliente) motivo = "Otro cliente";
              else if (lleno) motivo = `Máximo ${MAX_GRUPO} pedidos`;
              return (
                <button
                  key={r.numero_pedido}
                  type="button"
                  role="checkbox"
                  aria-checked={marcado}
                  onClick={() => {
                    if (deshabilitado) return;
                    alternarMarca(r);
                  }}
                  disabled={deshabilitado}
                  style={{
                    width: "100%",
                    textAlign: "left",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                    padding: "12px 16px",
                    background: "transparent",
                    border: "none",
                    borderBottom:
                      i < resultados.length - 1
                        ? "1px solid var(--border)"
                        : "none",
                    cursor: deshabilitado ? "not-allowed" : "pointer",
                    opacity: deshabilitado ? 0.55 : 1,
                    background: marcado ? "var(--primary-subtle)" : "transparent",
                  }}
                  onMouseEnter={(ev) => {
                    if (!deshabilitado)
                      ev.currentTarget.style.background = "var(--primary-subtle)";
                  }}
                  onMouseLeave={(ev) => {
                    ev.currentTarget.style.background = marcado ? "var(--primary-subtle)" : "transparent";
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 5,
                      flexShrink: 0,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      border: `2px solid ${marcado ? "var(--primary)" : "var(--border-strong, #cbd5e1)"}`,
                      background: marcado ? "var(--primary)" : "transparent",
                      color: "#fff",
                    }}
                  >
                    {marcado && <Check size={14} strokeWidth={3} />}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      #{r.numero_pedido}
                    </div>
                    <div
                      style={{
                        fontSize: 13,
                        color: "var(--text-secondary)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {limpiarCliente(r.cliente)}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700 }}>
                      {formatearMonto(Number(r.monto))}
                    </div>
                    <div
                      style={{
                        fontSize: 11.5,
                        color: motivo ? "var(--warning)" : "var(--text-muted)",
                        fontWeight: motivo ? 600 : 400,
                      }}
                    >
                      {motivo || fechaCorta(r.fecha)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
        {hayMas && (
          <div
            style={{
              padding: "10px 16px",
              fontSize: 12,
              color: "var(--text-muted)",
              borderTop: "1px solid var(--border)",
            }}
          >
            Hay más resultados. Escribí más dígitos o más letras para afinar.
          </div>
        )}
        {resultados.length > 0 && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              padding: "12px 16px",
              borderTop: "1px solid var(--border)",
            }}
          >
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
              {marcados.length === 0
                ? "Tildá los pedidos a cargar"
                : `${marcados.length} ${marcados.length === 1 ? "pedido" : "pedidos"} · ${formatearMonto(
                    marcados.reduce((t, m) => t + Number(m.monto || 0), 0),
                  )}`}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={aceptarMarcados}
              disabled={marcados.length === 0}
            >
              Aceptar
            </button>
          </div>
        )}
      </div>
    </div>
  );

  const clienteLimpio = seleccionado ? limpiarCliente(seleccionado.cliente) : "";

  return (
    <>
    <div
      className="modal-overlay"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal">
        <div className="modal-header">
          <h3
            style={{
              fontFamily: "Montserrat, sans-serif",
              fontSize: 16,
              fontWeight: 700,
            }}
          >
            {excepcion ? "Nuevo pedido · excepción" : "Nuevo pedido"}
          </h3>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Carga como excepción: solo el administrador */}
          {esAdmin && (
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                marginBottom: 14,
                fontSize: 13,
                fontWeight: 600,
                cursor: "pointer",
                color: excepcion ? "var(--warning)" : "var(--text-secondary)",
              }}
            >
              <input
                type="checkbox"
                checked={excepcion}
                onChange={(e) => cambiarExcepcion(e.target.checked)}
                style={{ width: 16, height: 16, cursor: "pointer" }}
              />
              Cargar como excepción (control de venta o vendido)
            </label>
          )}

          {/* Buscador: número de pedido o cliente */}
          <div className="form-group">
            <label className="form-label">Pedido o cliente *</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="input"
                placeholder="Número de pedido o nombre del cliente"
                value={texto}
                onChange={(e) => {
                  setTexto(e.target.value);
                  setSeleccionado(null);
                  setElegidos([]);
                  setMarcados([]);
                  setResultados(null);
                  setError("");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !buscando) buscarPedido();
                }}
                autoFocus
                type="text"
                name="busqueda-odoo"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                data-lpignore="true"
                data-form-type="other"
                style={{ flex: 1 }}
              />
              <button
                className="btn btn-primary"
                onClick={buscarPedido}
                disabled={buscando}
                style={{ whiteSpace: "nowrap" }}
              >
                {buscando ? (
                  "Buscando..."
                ) : (
                  <>
                    <Search size={15} /> Buscar
                  </>
                )}
              </button>
            </div>
            {!seleccionado && elegidos.length === 0 && resultados === null && !buscando && (
              <p
                style={{
                  fontSize: 12,
                  color: "var(--text-muted)",
                  marginTop: 6,
                }}
              >
                Escribí el número completo, los últimos dígitos o parte del
                nombre del cliente, y tocá Buscar.
              </p>
            )}
          </div>

          {/* Carga en grupo: varios pedidos del mismo cliente */}
          {elegidos.length > 1 && (
            <div className="form-group">
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 8,
                  background: "var(--primary-subtle)",
                  border: "1px solid var(--primary)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                        color: "var(--primary)",
                      }}
                    >
                      {elegidos.length} pedidos
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: "var(--primary)" }}>
                      {limpiarCliente(elegidos[0].cliente)}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        textTransform: "uppercase",
                        letterSpacing: "0.05em",
                        color: "var(--text-muted)",
                      }}
                    >
                      Total
                    </div>
                    <div style={{ fontSize: 16, fontWeight: 800 }}>
                      {formatearMonto(elegidos.reduce((t, m) => t + Number(m.monto || 0), 0))}
                    </div>
                    <button
                      type="button"
                      onClick={abrirListado}
                      style={{
                        marginTop: 4,
                        background: "none",
                        border: "none",
                        padding: 0,
                        fontSize: 12,
                        color: "var(--primary)",
                        cursor: "pointer",
                        textDecoration: "underline",
                      }}
                    >
                      Cambiar
                    </button>
                  </div>
                </div>
                <div style={{ marginTop: 10, display: "flex", flexDirection: "column", gap: 4 }}>
                  {elegidos.map((r) => (
                    <div
                      key={r.numero_pedido}
                      style={{ display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}
                    >
                      <span style={{ fontWeight: 600 }}>#{r.numero_pedido}</span>
                      <span style={{ color: "var(--text-secondary)" }}>{formatearMonto(Number(r.monto))}</span>
                    </div>
                  ))}
                </div>
              </div>
              <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
                Estado, horario y pago valen para todos. Cada pedido se carga por separado, con su propio comentario de
                Odoo.
              </p>
            </div>
          )}

          {/* Pedido elegido */}
          {seleccionado && (
            <div className="form-group">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "12px 14px",
                  borderRadius: 8,
                  background: "var(--primary-subtle)",
                  border: "1px solid var(--primary)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      color: "var(--primary)",
                    }}
                  >
                    Pedido #{seleccionado.numero_pedido}
                  </div>
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 700,
                      color: "var(--primary)",
                    }}
                  >
                    {clienteLimpio}
                  </div>
                  {clienteLimpio !== seleccionado.cliente && (
                    <div
                      style={{
                        fontSize: 11.5,
                        color: "var(--text-muted)",
                        marginTop: 2,
                      }}
                    >
                      {seleccionado.cliente}
                    </div>
                  )}
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div
                    style={{
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      color: "var(--text-muted)",
                    }}
                  >
                    Monto
                  </div>
                  <div style={{ fontSize: 16, fontWeight: 800 }}>
                    {formatearMonto(Number(seleccionado.monto))}
                  </div>
                  {resultados && resultados.length > 0 && (
                    <button
                      type="button"
                      onClick={abrirListado}
                      style={{
                        marginTop: 4,
                        background: "none",
                        border: "none",
                        padding: 0,
                        fontSize: 12,
                        color: "var(--primary)",
                        cursor: "pointer",
                        textDecoration: "underline",
                      }}
                    >
                      Cambiar
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {excepcion ? (
            <div
              className="form-group"
              style={{ padding: "12px 14px", borderRadius: 8, border: "1px solid var(--warning)", background: "var(--warning-bg)" }}
            >
              <div style={{ fontSize: 12.5, color: "var(--warning)", fontWeight: 700, marginBottom: 10 }}>
                El pedido entra directo como «Entregado», con el monto de Odoo, y queda marcado como excepción.
              </div>
              <label className="form-label">Fecha de entrega *</label>
              <input
                className="input"
                type="date"
                value={fechaEntrega}
                max={hoyArgentina()}
                onChange={(e) => setFechaEntrega(e.target.value)}
                style={{ maxWidth: 200, marginBottom: 10 }}
              />
              <label className="form-label">Motivo de la excepción *</label>
              <textarea
                className="input"
                placeholder="Ej: pedido viejo que no se había cargado, se pasó por alto..."
                value={motivoExcepcion}
                onChange={(e) => {
                  setMotivoExcepcion(e.target.value);
                  setError("");
                }}
                rows={2}
                maxLength={500}
                style={{ resize: "vertical", minHeight: 56, width: "100%" }}
              />
            </div>
          ) : (
            <>
          <div className="form-group">
              <label className="form-label">Estado inicial</label>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: 8,
                }}
              >
                {estadosDisponibles.map((key) => {
                  const e = ESTADOS[key];
                  const activo = estado === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setEstado(key);
                        setHoraDesde(null);
                      }}
                      style={{
                        padding: "10px 8px",
                        borderRadius: 8,
                        fontSize: 12.5,
                        fontWeight: activo ? 700 : 600,
                        border: `1px solid ${activo ? e.color : "transparent"}`,
                        boxShadow: activo ? `inset 0 0 0 1px ${e.color}` : "none",
                        background: e.bg,
                        color: e.color,
                        opacity: activo ? 1 : 0.6,
                        textAlign: "center",
                        transition: "transform 0.12s, filter 0.12s, opacity 0.12s",
                        cursor: "pointer",
                      }}
                      onMouseEnter={(ev) => {
                        ev.currentTarget.style.filter = "brightness(1.25)";
                        ev.currentTarget.style.transform = "translateY(-1px)";
                      }}
                      onMouseLeave={(ev) => {
                        ev.currentTarget.style.filter = "none";
                        ev.currentTarget.style.transform = "none";
                      }}
                    >
                      {e.icono} {e.label}
                    </button>
                  );
                })}
              </div>
            </div>
  
            {horarios.aplica && (
              <div className="form-group">
                <label className="form-label">Horario de retiro (opcional)</label>
                {horarios.sinHorarios ? (
                  <div
                    style={{
                      padding: "10px 12px",
                      borderRadius: 8,
                      background: "var(--warning-bg)",
                      color: "var(--warning)",
                      fontSize: 13,
                    }}
                  >
                    Ya no se pueden asignar horarios para hoy. El pedido se carga
                    sin horario.
                  </div>
                ) : (
                  <>
                    <p
                      style={{
                        fontSize: 12.5,
                        color: "var(--text-secondary)",
                        marginBottom: 8,
                      }}
                    >
                      Horarios de {horarios.descripcionDia}. El cliente puede
                      venir a partir de esa hora.
                    </p>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns:
                          "repeat(auto-fill, minmax(84px, 1fr))",
                        gap: 8,
                      }}
                    >
                      {[null, ...horarios.horas].map((h) => {
                        const activo = horaDesde === h;
                        return (
                          <button
                            key={h || "sin"}
                            onClick={() => setHoraDesde(h)}
                            style={{
                              padding: "9px 0",
                              borderRadius: 8,
                              fontSize: 13,
                              fontWeight: activo ? 700 : 500,
                              border: `1px solid ${activo ? "var(--primary)" : "var(--border)"}`,
                              background: activo
                                ? "var(--primary-subtle)"
                                : "transparent",
                              color: activo
                                ? "var(--primary)"
                                : "var(--text-secondary)",
                              transition: "transform 0.12s, filter 0.12s",
                              cursor: "pointer",
                            }}
                            onMouseEnter={(ev) => {
                              ev.currentTarget.style.filter = "brightness(1.25)";
                              ev.currentTarget.style.transform =
                                "translateY(-1px)";
                            }}
                            onMouseLeave={(ev) => {
                              ev.currentTarget.style.filter = "none";
                              ev.currentTarget.style.transform = "none";
                            }}
                          >
                            {h || "Sin horario"}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
  
            <div className="form-group">
              <label className="form-label">Pago</label>
              <div style={{ display: "flex", gap: 8 }}>
                {[
                  { v: "solo_retira", l: "🔖 Solo retira" },
                  { v: "paga_ahora", l: "💵 Paga ahora" },
                ].map((op) => (
                  <button
                    key={op.v}
                    onClick={() => setPago(op.v)}
                    style={{
                      flex: 1,
                      padding: 10,
                      borderRadius: 8,
                      fontSize: 13,
                      border: `1px solid ${pago === op.v ? "var(--primary)" : "var(--border)"}`,
                      background:
                        pago === op.v ? "var(--primary-subtle)" : "transparent",
                      color:
                        pago === op.v
                          ? "var(--primary)"
                          : "var(--text-secondary)",
                      fontWeight: pago === op.v ? 700 : 400,
                    }}
                  >
                    {op.l}
                  </button>
                ))}
              </div>
            </div>
            </>
          )}

          {elegidos.length < 2 && (
            <div className="form-group">
              <label className="form-label">
                Comentario / observaciones (opcional)
              </label>
              <textarea
                className="input"
                placeholder="Ej: op1, cliente con urgencia..."
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
                rows={2}
                style={{ resize: "vertical", minHeight: 60 }}
              />
            </div>
          )}

          {error && <p className="form-error">{error}</p>}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            onClick={handleSubmit}
            disabled={loading}
          >
            {loading ? (
              <>
                <span className="spinner" />
                {progreso ? `Guardando ${progreso.hecho + 1} de ${progreso.total}...` : "Guardando..."}
              </>
            ) : excepcion ? (
              elegidos.length > 1 ? `Cargar ${elegidos.length} como entregados` : "Cargar como entregado"
            ) : elegidos.length > 1 ? (
              `Guardar ${elegidos.length} pedidos`
            ) : (
              "Guardar pedido"
            )}
          </button>
        </div>
      </div>
    </div>
    {popup}

    {/* Cliente con cuenta pendiente: se pregunta antes de mandar el pedido a armar */}
    {preguntaCuenta && (
      <div
        onClick={(e) => e.target === e.currentTarget && setPreguntaCuenta(false)}
        style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(0,0,0,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: 18 }}
      >
        <div style={{ background: "var(--surface)", borderRadius: 14, padding: "22px 24px", maxWidth: 540, width: "100%", boxShadow: "0 18px 50px rgba(0,0,0,0.3)" }}>
          <h3 style={{ margin: 0, fontSize: 18, display: "flex", alignItems: "center", gap: 9, color: "var(--warning)" }}>
            ⚠️ El cliente tiene la cuenta pendiente
          </h3>
          <div style={{ marginTop: 14 }}>
            {conCuenta.map(({ pedido, cuenta }) => (
              <div key={pedido.numero_pedido} style={{ marginBottom: 12, paddingLeft: 12, borderLeft: `4px solid ${LISTAS[cuenta.estado].color}` }}>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>{limpiarCliente(pedido.cliente)}</div>
                <div style={{ fontSize: 13, color: LISTAS[cuenta.estado].color, fontWeight: 600, marginTop: 2 }}>
                  {LISTAS[cuenta.estado].icono} {LISTAS[cuenta.estado].label}
                </div>
                <div style={{ fontSize: 12.5, color: "var(--text-secondary)", marginTop: 2 }}>
                  {LISTAS[cuenta.estado].descripcion}
                </div>
              </div>
            ))}
          </div>
          <p style={{ fontSize: 13.5, color: "var(--text-secondary)", marginTop: 4 }}>
            Podés cargar el pedido igual: Expedición lo va a ver marcado y sabrá que no debe despacharlo sin
            consultar antes. ¿Lo cargás?
          </p>
          <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 18, flexWrap: "wrap" }}>
            <button className="btn btn-ghost" onClick={() => setPreguntaCuenta(false)} disabled={loading}>
              No, cancelar
            </button>
            <button
              className="btn btn-primary"
              onClick={async () => {
                setPreguntaCuenta(false);
                await ejecutarGuardado();
              }}
              disabled={loading}
            >
              Sí, cargar igual
            </button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
