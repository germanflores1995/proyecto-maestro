import { useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowDown } from "lucide-react";
import { ESTADOS } from "../../utils/constants";
import { formatearMonto, formatearFechaHora } from "../../utils/helpers";
import MarcaCuenta from "../shared/MarcaCuenta";
import { useCuentasPendientes } from "../../hooks/useCuentasPendientes";
import { usePaginacion } from "../../hooks/usePaginacion";
import Paginador from "../shared/Paginador";
import { limpiarCliente } from "../../utils/ordenar";

// Columnas con ancho proporcional. La tabla ocupa todo el ancho sin scroll horizontal.
// El ancho se puede cambiar arrastrando el borde del título, igual que en Expedición,
// y queda guardado en el navegador (doble clic en el borde: vuelve al ancho original).
// En celular se oculta "Vendedor" para que entren las demás.
const COLUMNAS = [
  { key: "numero", label: "Pedido", ancho: 10, min: 6, clase: "" },
  { key: "cliente", label: "Cliente", ancho: 27, min: 12, clase: "" },
  { key: "vendedor", label: "Vendedor", ancho: 12, min: 7, clase: "mp-col-vend" },
  { key: "comentario", label: "Comentario", ancho: 19, min: 8, clase: "mp-col-com" },
  { key: "entrega", label: "Entrega", ancho: 12, min: 8, clase: "" },
  { key: "monto", label: "Monto", ancho: 11, min: 8, derecha: true, clase: "" },
  { key: "estado", label: "Estado", ancho: 16, min: 9, clase: "" },
];
const ANCHOS_DEF = Object.fromEntries(COLUMNAS.map((c) => [c.key, c.ancho]));
const CLAVE_ANCHOS = "maestro_anchos_mis_pedidos_v1";

function leerAnchos() {
  try {
    const g = JSON.parse(localStorage.getItem(CLAVE_ANCHOS) || "null");
    if (g && typeof g === "object") return { ...ANCHOS_DEF, ...g };
  } catch {
    /* sin almacenamiento: se usan los anchos por defecto */
  }
  return ANCHOS_DEF;
}

// Pestañas, igual que en Expedición
const PESTANAS = [
  { key: "para_armar", label: "Para armar", color: "#2563eb", bg: "rgba(37, 99, 235, 0.12)" },
  { key: "listos", label: "Listos para entregar", color: "#16a34a", bg: "rgba(22, 163, 74, 0.12)" },
  { key: "entregados", label: "Entregados", color: "#0d9488", bg: "rgba(13, 148, 136, 0.12)" },
  { key: "cancelados", label: "Cancelados", color: "#dc2626", bg: "rgba(220, 38, 38, 0.12)" },
];

const CSS = `
.mp-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--border); margin-bottom: 12px; overflow-x: auto; }
.mp-tab { display: inline-flex; align-items: center; }
.mp-tabla { width: 100%; border-collapse: collapse; table-layout: fixed; }
.mp-sub-com { display: none; }
.mp-manija { position: absolute; top: 0; bottom: 0; right: -8px; width: 16px; cursor: col-resize; display: flex; justify-content: center; z-index: 1; }
.mp-tabla th:last-child .mp-manija { right: 0; }
.mp-manija i { width: 2px; height: 100%; background: var(--border-strong, #cbd2e0); border-radius: 2px; transition: background .12s; }
.mp-manija:hover i { background: var(--primary); }

@media (max-width: 640px) {
  .mp-col-com { display: none !important; }
  .mp-manija { display: none !important; }
  .mp-tabla { table-layout: auto !important; }
  .mp-tabla col { width: auto !important; }
  .mp-sub-com { display: block; font-size: 11px; font-weight: 400; color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; margin-top: 2px; }
  .mp-tabs { display: grid !important; grid-template-columns: 1fr 1fr; gap: 4px; overflow: visible !important; border-bottom: none; margin-bottom: 10px; }
  .mp-tab { display: inline-flex !important; align-items: center; justify-content: center; flex-wrap: wrap; white-space: normal !important; text-align: center; padding: 8px 6px !important; font-size: 12px !important; line-height: 1.25; }
  .mp-tab span { margin-left: 6px !important; padding: 1px 6px !important; font-size: 10.5px !important; }
  .mp-col-vend { display: none !important; }
  .mp-tabla th, .mp-tabla td { padding: 8px 6px !important; font-size: 12px !important; }
  .mp-tabla th { font-size: 10px !important; letter-spacing: 0 !important; }
  .mp-tabla .badge { font-size: 10px !important; padding: 2px 6px !important; }
}
`;

const tiempo = (fecha) => (fecha ? new Date(fecha).getTime() : 0);

const enGrupo = {
  para_armar: (p) => !["listo_para_entregar", "entregado", "cancelado"].includes(p.estado),
  listos: (p) => p.estado === "listo_para_entregar",
  entregados: (p) => p.estado === "entregado",
  cancelados: (p) => p.estado === "cancelado",
};

function valorColumna(key, p, usuariosMap) {
  switch (key) {
    case "numero":
      return p.numero_pedido || "";
    case "cliente":
      return limpiarCliente(p.cliente_nombre).toLowerCase();
    case "vendedor":
      return (usuariosMap[p.vendedor_id]?.nombre || "").toLowerCase();
    case "comentario":
      return (p.observaciones || "").toLowerCase();
    case "entrega":
      return tiempo(p.entregado_at);
    case "monto":
      return Number(p.monto || 0);
    case "estado":
      return (ESTADOS[p.estado]?.label || "").toLowerCase();
    default:
      return "";
  }
}

// Orden por defecto: activos como vienen; entregados y cancelados, el más reciente primero
function ordenPorDefecto(lista, pestana) {
  if (pestana === "para_armar" || pestana === "listos") return lista;
  const fecha = pestana === "entregados" ? (p) => tiempo(p.entregado_at) : (p) => tiempo(p.created_at);
  return [...lista].sort((a, b) => fecha(b) - fecha(a));
}

// respetarOrden: true cuando la lista ya viene ordenada por el selector "Ordenar" de la pantalla.
// En ese caso no se aplica el orden por defecto de la pestaña. El orden por título de columna
// (orden) sigue mandando sobre todo cuando está activo.
export default function TablaMisPedidos({ pedidos, usuariosMap, orden, onOrdenar, onSelect, respetarOrden = false, sinPestanas = false }) {
  const [pestana, setPestana] = useState("para_armar");
  const { indice: indiceCuentas } = useCuentasPendientes();
  const [anchos, setAnchos] = useState(leerAnchos);
  const anchosRef = useRef(anchos);
  anchosRef.current = anchos;
  const tablaRef = useRef(null);
  const totalAncho = COLUMNAS.reduce((acc, c) => acc + anchos[c.key], 0);

  const guardarAnchos = (a) => {
    try {
      localStorage.setItem(CLAVE_ANCHOS, JSON.stringify(a));
    } catch {
      /* ignorar: sin almacenamiento el ancho dura hasta recargar */
    }
  };

  // Arrastrar el borde del título. El movimiento en píxeles se traduce al «peso»
  // de la columna, porque los anchos son proporcionales y la tabla no tiene scroll.
  const iniciarArrastre = (e, col) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const w0 = anchosRef.current[col.key];
    const total0 = COLUMNAS.reduce((acc, c) => acc + anchosRef.current[c.key], 0);
    const anchoTabla = tablaRef.current?.offsetWidth || 1000;
    const porPixel = total0 / anchoTabla;
    const mover = (ev) => {
      const w = Math.max(col.min, Math.min(total0, w0 + (ev.clientX - x0) * porPixel));
      setAnchos((a) => ({ ...a, [col.key]: w }));
    };
    const soltar = () => {
      window.removeEventListener("mousemove", mover);
      window.removeEventListener("mouseup", soltar);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      guardarAnchos(anchosRef.current);
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", mover);
    window.addEventListener("mouseup", soltar);
  };

  const restablecer = (col) => {
    const a = { ...anchosRef.current, [col.key]: col.ancho };
    setAnchos(a);
    guardarAnchos(a);
  };

  const conteos = useMemo(
    () => Object.fromEntries(PESTANAS.map((t) => [t.key, pedidos.filter(enGrupo[t.key]).length])),
    [pedidos],
  );

  const filas = useMemo(() => {
    // Con sinPestanas se muestran todos los pedidos recibidos, sin agrupar:
    // es lo que hace falta para los resultados de una búsqueda en el historial.
    const delGrupo = sinPestanas ? pedidos : pedidos.filter(enGrupo[pestana]);
    let lista = respetarOrden ? delGrupo : ordenPorDefecto(delGrupo, pestana);
    if (orden?.col) {
      lista = [...lista].sort((a, b) => {
        const va = valorColumna(orden.col, a, usuariosMap);
        const vb = valorColumna(orden.col, b, usuariosMap);
        let r;
        if (typeof va === "number" && typeof vb === "number") r = va - vb;
        else r = String(va).localeCompare(String(vb), "es", { numeric: true, sensitivity: "base" });
        return r * orden.dir;
      });
    }
    return lista;
  }, [pedidos, pestana, usuariosMap, orden, respetarOrden, sinPestanas]);

  // Paginado: al cambiar de pestaña o de orden se vuelve a la primera página
  const pag = usePaginacion(
    filas,
    `${pestana}|${sinPestanas ? "hist" : ""}|${orden?.col || ""}|${orden?.dir || ""}`,
  );

  return (
    <div>
      <style>{CSS}</style>

      {/* Pestañas */}
      {!sinPestanas && (
      <div className="mp-tabs">
        {PESTANAS.map((t) => {
          const activa = pestana === t.key;
          return (
            <button
              key={t.key}
              className="mp-tab"
              onClick={() => setPestana(t.key)}
              style={{
                padding: "10px 14px",
                background: "transparent",
                border: "none",
                borderBottom: `3px solid ${activa ? t.color : "transparent"}`,
                color: activa ? t.color : "var(--text-secondary)",
                fontWeight: activa ? 700 : 600,
                fontSize: 14,
                cursor: "pointer",
                whiteSpace: "nowrap",
                fontFamily: "inherit",
              }}
            >
              {t.label}
              <span
                style={{
                  marginLeft: 8,
                  background: t.bg,
                  color: t.color,
                  fontSize: 11,
                  fontWeight: 700,
                  padding: "2px 8px",
                  borderRadius: 999,
                }}
              >
                {conteos[t.key]}
              </span>
            </button>
          );
        })}
      </div>
      )}

      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <table className="mp-tabla" ref={tablaRef}>
          <colgroup>
            {COLUMNAS.map((c) => (
              <col key={c.key} className={c.clase} style={{ width: `${(anchos[c.key] / totalAncho) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr style={{ background: "var(--surface-container, #f1f5f9)" }}>
              {COLUMNAS.map((c) => {
                const activa = orden?.col === c.key;
                return (
                  <th
                    key={c.key}
                    onClick={() => onOrdenar(c.key)}
                    title="Tocá para ordenar"
                    className={c.clase}
                    style={{
                      padding: "10px 10px",
                      fontSize: 11,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.04em",
                      textAlign: c.derecha ? "right" : "left",
                      color: activa ? "var(--primary)" : "var(--text-muted)",
                      cursor: "pointer",
                      userSelect: "none",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      borderBottom: "1px solid var(--border)",
                      position: "relative",
                    }}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      {c.label}
                      {activa && (orden.dir === 1 ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </span>
                    <span
                      className="mp-manija"
                      onClick={(e) => e.stopPropagation()}
                      onMouseDown={(e) => iniciarArrastre(e, c)}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        restablecer(c);
                      }}
                      title="Arrastrá para cambiar el ancho (doble clic: restablecer)"
                    >
                      <i />
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {pag.porcion.map((p) => (
              <Fila key={p.id} pedido={p} usuariosMap={usuariosMap} onSelect={onSelect} indiceCuentas={indiceCuentas} />
            ))}
          </tbody>
        </table>

        {pag.total === 0 && (
          <div style={{ padding: "30px 10px", textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            {sinPestanas ? "No hay pedidos para mostrar." : "No hay pedidos en esta pestaña."}
          </div>
        )}
      </div>

      <Paginador
        pagina={pag.pagina}
        totalPaginas={pag.totalPaginas}
        total={pag.total}
        desde={pag.desde}
        hasta={pag.hasta}
        onPagina={pag.setPagina}
      />
    </div>
  );
}

const celda = {
  padding: "10px 10px",
  fontSize: 13,
  borderBottom: "1px solid var(--border)",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
};

function Fila({ pedido: p, usuariosMap, onSelect, indiceCuentas }) {
  const estado = ESTADOS[p.estado];
  const vendedor = usuariosMap[p.vendedor_id]?.nombre || "—";
  const cliente = limpiarCliente(p.cliente_nombre) || "—";
  return (
    <tr onClick={() => onSelect(p)} style={{ cursor: "pointer" }}>
      <td style={{ ...celda, fontWeight: 700, color: "var(--text-muted)" }}>#{p.numero_pedido}</td>
      <td style={{ ...celda, fontWeight: 600 }} title={cliente}>
        {cliente}
        <MarcaCuenta pedido={p} indice={indiceCuentas} />
        {p.observaciones && <div className="mp-sub-com" title={p.observaciones}>💬 {p.observaciones}</div>}
      </td>
      <td className="mp-col-vend" style={celda} title={vendedor}>{vendedor}</td>
      <td
        className="mp-col-com"
        style={{ ...celda, color: p.observaciones ? "var(--text-secondary)" : "var(--text-muted)" }}
        title={p.observaciones || ""}
      >
        {p.observaciones || "—"}
      </td>
      <td style={celda}>{p.entregado_at ? formatearFechaHora(p.entregado_at) : "—"}</td>
      <td style={{ ...celda, textAlign: "right", fontWeight: 700 }}>
        {p.monto != null ? formatearMonto(p.monto) : "—"}
      </td>
      <td style={celda}>
        {estado && (
          <span
            className="badge"
            style={{
              background: estado.bg,
              color: estado.color,
              fontSize: 11,
              maxWidth: "100%",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              display: "inline-block",
            }}
          >
            {estado.label}
          </span>
        )}
      </td>
    </tr>
  );
}
