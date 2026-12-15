import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, RefreshCw, Search } from "lucide-react";
import { formatearFechaHora } from "../../utils/helpers";
import { limpiarCliente } from "../../utils/ordenar";
import { cargarConstancias } from "../../lib/notasCredito";
import DetalleConstancia, { TIPOS_CONSTANCIA } from "./DetalleConstancia";
import { CeldaObservaciones } from "./Observaciones";

// Lista de cambios, pendientes de entrega o devoluciones rechazadas, con el formato de «Mis pedidos».
// Usa los estilos de ListaNotasCredito (CSS_NC), que la página ya carga.

// Cambios y pendientes de entrega: pendiente → realizado/entregado.
// Rechazadas: quedan registradas al cargarlas.
const PESTANAS = {
  cambio: [
    { key: "pendiente", label: "Pendientes", color: "#d97706", bg: "rgba(217, 119, 6, 0.14)" },
    { key: "realizada", label: "Realizados", color: "#16a34a", bg: "rgba(22, 163, 74, 0.12)" },
    { key: "anulada", label: "Anulados", color: "#64748b", bg: "rgba(100, 116, 139, 0.14)" },
  ],
  pendiente_entrega: [
    { key: "pendiente", label: "Pendientes", color: "#d97706", bg: "rgba(217, 119, 6, 0.14)" },
    { key: "realizada", label: "Entregados", color: "#16a34a", bg: "rgba(22, 163, 74, 0.12)" },
    { key: "anulada", label: "Anulados", color: "#64748b", bg: "rgba(100, 116, 139, 0.14)" },
  ],
  rechazada: [
    { key: "registrada", label: "Rechazadas", color: "#dc2626", bg: "rgba(220, 38, 38, 0.12)" },
    { key: "anulada", label: "Anuladas", color: "#64748b", bg: "rgba(100, 116, 139, 0.14)" },
  ],
};

const COLUMNAS = [
  { key: "id", label: "N°", ancho: 6, clase: "nc-col-nc" },
  { key: "pedido", label: "Pedido", ancho: 12, clase: "nc-col-pedido" },
  { key: "cliente", label: "Cliente", ancho: 25, clase: "" },
  { key: "observaciones", label: "Observaciones", ancho: 22, clase: "nc-col-obs" },
  { key: "fecha", label: "Fecha", ancho: 13, clase: "nc-col-fecha" },
  { key: "por", label: "Cargada por", ancho: 13, clase: "nc-col-por" },
  { key: "articulos", label: "Artículos", ancho: 9, derecha: true, clase: "" },
];
const TOTAL_ANCHO = COLUMNAS.reduce((a, c) => a + c.ancho, 0);

const cantArticulos = (c) => c.items.length;

function valor(col, c) {
  switch (col) {
    case "id":
      return c.id;
    case "pedido":
      return c.numero_pedido || "";
    case "cliente":
      return limpiarCliente(c.cliente).toLowerCase();
    case "fecha":
      return new Date(c.created_at).getTime();
    case "observaciones":
      return (c.observaciones || "").toLowerCase();
    case "por":
      return (c.creado_por_nombre || "").toLowerCase();
    case "articulos":
      return cantArticulos(c);
    default:
      return "";
  }
}

export default function ListaConstancias({ tipo, recargarKey = 0 }) {
  const [filas, setFilas] = useState(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [pestana, setPestana] = useState(PESTANAS[tipo][0].key);
  const [busqueda, setBusqueda] = useState("");
  const [orden, setOrden] = useState(null);
  const [abierta, setAbierta] = useState(null);

  const cargar = useCallback(async () => {
    setError("");
    try {
      setFilas(await cargarConstancias(tipo));
    } catch (e) {
      setError(e.message);
      setFilas((f) => f || []);
    }
  }, [tipo]);

  useEffect(() => {
    cargar();
  }, [cargar, recargarKey]);

  const buscadas = useMemo(() => {
    const q = busqueda.trim().toLowerCase().replace(/^#/, "");
    if (!q) return filas || [];
    return (filas || []).filter(
      (c) =>
        (c.numero_pedido || "").toLowerCase().includes(q) ||
        c.cliente.toLowerCase().includes(q) ||
        String(c.id) === q ||
        c.items.some((i) => (i.codigo || "").toLowerCase().includes(q) || i.producto.toLowerCase().includes(q)),
    );
  }, [filas, busqueda]);

  const conteos = useMemo(() => {
    const r = {};
    buscadas.forEach((c) => {
      r[c.estado] = (r[c.estado] || 0) + 1;
    });
    return r;
  }, [buscadas]);

  const visibles = useMemo(() => {
    const lista = buscadas.filter((c) => c.estado === pestana);
    if (!orden) return lista; // por defecto, la más reciente primero
    return [...lista].sort((a, b) => {
      const va = valor(orden.col, a);
      const vb = valor(orden.col, b);
      const r =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" });
      return r * orden.dir;
    });
  }, [buscadas, pestana, orden]);

  const ordenar = (col) =>
    setOrden((o) => (o?.col !== col ? { col, dir: 1 } : o.dir === 1 ? { col, dir: -1 } : null));

  const nombre = TIPOS_CONSTANCIA[tipo].nombrePlural;

  return (
    <div>
      <div className="mp-filtros">
        <div className="nc-buscar">
          <Search size={15} />
          <input
            className="input"
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar cliente, pedido, artículo o N°"
            aria-label={`Buscar ${nombre}`}
          />
        </div>
        <div className="mp-espacio" />
        <button className="btn btn-ghost" onClick={cargar} title="Actualizar">
          <RefreshCw size={15} /> Actualizar
        </button>
      </div>

      {error && <div className="nc-error">{error}</div>}
      {aviso && <div className="nc-ok">{aviso}</div>}

      <div className="nc-tabs">
        {PESTANAS[tipo].map((t) => {
          const activa = pestana === t.key;
          return (
            <button
              key={t.key}
              className="nc-tab"
              onClick={() => setPestana(t.key)}
              style={{
                borderBottomColor: activa ? t.color : "transparent",
                color: activa ? t.color : "var(--text-secondary)",
                fontWeight: activa ? 700 : 600,
              }}
            >
              {t.label}
              <span style={{ background: t.bg, color: t.color }}>{conteos[t.key] || 0}</span>
            </button>
          );
        })}
      </div>

      {filas === null ? (
        <div style={{ display: "flex", justifyContent: "center", padding: 60 }}>
          <span className="spinner" style={{ width: 24, height: 24 }} />
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <table className="nc-tabla">
            <colgroup>
              {COLUMNAS.map((c) => (
                <col key={c.key} className={c.clase} style={{ width: `${(c.ancho / TOTAL_ANCHO) * 100}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr>
                {COLUMNAS.map((c) => {
                  const activa = orden?.col === c.key;
                  return (
                    <th
                      key={c.key}
                      className={`${c.clase}${c.derecha ? " nc-der" : ""}${activa ? " activa" : ""}`}
                      onClick={() => ordenar(c.key)}
                      title="Tocá para ordenar"
                    >
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        {c.label}
                        {activa && (orden.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibles.map((c) => (
                <tr key={c.id} onClick={() => setAbierta(c)}>
                  <td className="nc-col-nc" style={{ fontWeight: 700, color: "var(--text-muted)" }}>
                    #{c.id}
                  </td>
                  <td className="nc-col-pedido" style={{ fontWeight: 600 }}>
                    {c.numero_pedido || "—"}
                  </td>
                  <td className="nc-cli" style={{ fontWeight: 600 }} title={c.cliente}>
                    {limpiarCliente(c.cliente) || c.cliente}
                    <div className="nc-sub-movil">
                      {c.numero_pedido ? `#${c.numero_pedido} · ` : ""}N° {c.id} · {formatearFechaHora(c.created_at)}
                      {c.observaciones ? <div className="nc-obs-movil">{c.observaciones}</div> : null}
                    </div>
                  </td>
                  <td className="nc-col-obs">
                    <CeldaObservaciones texto={c.observaciones} />
                  </td>
                  <td className="nc-col-fecha">{formatearFechaHora(c.created_at)}</td>
                  <td className="nc-col-por">{c.creado_por_nombre || "—"}</td>
                  <td className="nc-der">{cantArticulos(c)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {visibles.length === 0 && (
            <div className="nc-vacio">
              {busqueda.trim() ? "Nada coincide con la búsqueda." : `No hay ${nombre} en esta pestaña.`}
            </div>
          )}
        </div>
      )}

      {abierta && (
        <DetalleConstancia
          constancia={abierta}
          onClose={() => setAbierta(null)}
          /* Guardar observaciones no cierra el detalle: solo refresca la lista de atrás */
          onActualizar={cargar}
          onCambio={async (msg) => {
            setAbierta(null);
            setAviso(msg);
            await cargar();
          }}
        />
      )}
    </div>
  );
}
