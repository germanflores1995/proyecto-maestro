import { useEffect, useState } from "react";
import { History, Search, X } from "lucide-react";
import { buscarPedidosEnHistorial } from "../../lib/consultas";

// Buscar un pedido en TODA la tabla, a pedido.
//
// La app tiene cargados solo los últimos días (ver DIAS_HISTORIAL en useAppData),
// así que el buscador de arriba solo encuentra pedidos recientes. Esto aparece
// debajo de los filtros cuando hay algo escrito, y recién consulta la base
// cuando el usuario toca el botón: no se dispara sola al tipear.
//
// Lo encontrado NO se dibuja acá: se le pasa al que la usa por `onResultados`,
// y la pantalla lo muestra con su tabla y sus tarjetas de siempre. Este bloque
// se queda solo con el aviso, el botón y el cartel de «volver a la lista».

export default function BusquedaHistorial({ busqueda, diasEnMemoria, onResultados }) {
  const q = (busqueda || "").trim();
  const [cuantos, setCuantos] = useState(null); // null = todavía no se buscó
  const [buscando, setBuscando] = useState(false);
  const [error, setError] = useState("");

  // Al cambiar el texto se descarta lo traído antes, para que la pantalla no
  // siga mostrando resultados de una búsqueda que ya no es la que está escrita
  useEffect(() => {
    setCuantos(null);
    setError("");
    onResultados?.(null);
    // onResultados no va en las dependencias: cambia en cada render del padre
    // y volvería a limpiar los resultados apenas se traen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  if (q.length < 3) return null;

  const buscar = async () => {
    setBuscando(true);
    setError("");
    try {
      const lista = await buscarPedidosEnHistorial(q);
      setCuantos(lista.length);
      // Con cero resultados no se cambia la vista: se avisa acá y la lista
      // normal queda como estaba.
      onResultados?.(lista.length ? lista : null);
    } catch (e) {
      setError(e.message);
      setCuantos(null);
      onResultados?.(null);
    } finally {
      setBuscando(false);
    }
  };

  const volver = () => {
    setCuantos(null);
    onResultados?.(null);
  };

  const mostrando = cuantos > 0;

  return (
    <div
      style={{
        marginBottom: 14,
        padding: "11px 13px",
        borderRadius: 10,
        border: "1px solid var(--border)",
        borderLeft: `4px solid ${mostrando ? "var(--success)" : "var(--primary)"}`,
        background: "var(--surface)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        {mostrando ? (
          <>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", flex: "1 1 240px" }}>
              <History size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              Mostrando <b>{cuantos}</b> {cuantos === 1 ? "pedido" : "pedidos"} del historial para «{q}»
              {cuantos === 100 ? " (los 100 más recientes)" : ""}.
            </div>
            <button className="btn btn-ghost" onClick={volver}>
              <X size={15} /> Volver a la lista
            </button>
          </>
        ) : (
          <>
            <div style={{ fontSize: 12.5, color: "var(--text-secondary)", flex: "1 1 240px" }}>
              <History size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              {cuantos === 0
                ? `No hay ningún pedido que coincida con «${q}» en todo el historial.`
                : `La lista tiene los últimos ${diasEnMemoria} días. Si el pedido es más viejo, buscalo en todo el historial.`}
            </div>
            <button className="btn btn-ghost" onClick={buscar} disabled={buscando}>
              {buscando ? <span className="spinner" /> : <Search size={15} />}
              {buscando ? "Buscando..." : cuantos === 0 ? "Buscar de nuevo" : `Buscar «${q}» en el historial`}
            </button>
          </>
        )}
      </div>

      {error && (
        <div
          style={{
            marginTop: 9,
            padding: "9px 11px",
            borderRadius: 8,
            background: "var(--danger-bg)",
            color: "var(--danger)",
            fontSize: 12.5,
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
