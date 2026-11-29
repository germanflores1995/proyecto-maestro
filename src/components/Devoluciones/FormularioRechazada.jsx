import { useState } from "react";
import { Plus, Search, Trash2, X } from "lucide-react";
import { limpiarCliente } from "../../utils/ordenar";
import { CampoObservaciones } from "./Observaciones";
import { buscarClientesOdoo, buscarPedidosTodos, clienteOdoo, crearConstancia } from "../../lib/notasCredito";

// Devolución rechazada: cliente (obligatorio, de Odoo), pedido (opcional),
// artículos cargados a mano y observaciones con el motivo.

const etiqueta = { fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em" };
const aNumero = (txt) => Number(String(txt).replace(",", "."));
export const filaVacia = () => ({ clave: Math.random().toString(36).slice(2), codigo: "", producto: "", cantidad: "1" });

export const filaValida = (f) => f.producto.trim() !== "" && aNumero(f.cantidad) > 0;
export const filaEmpezada = (f) => f.codigo.trim() !== "" || f.producto.trim() !== "";
export const filaAItem = (f, sentido) => ({
  sentido,
  codigo: f.codigo.trim(),
  producto: f.producto.trim(),
  cantidad: aNumero(f.cantidad),
});

const errorCaja = { marginBottom: 14, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 };

// Filas de artículos cargados a mano: código, descripción y cantidad
export function ArticulosManuales({ filas, setFilas }) {
  const cambiar = (clave, campo, valor) =>
    setFilas((prev) => prev.map((f) => (f.clave === clave ? { ...f, [campo]: valor } : f)));
  const quitar = (clave) => setFilas((prev) => (prev.length > 1 ? prev.filter((f) => f.clave !== clave) : [filaVacia()]));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {filas.map((f) => {
        const malaCantidad = filaEmpezada(f) && !(aNumero(f.cantidad) > 0);
        const faltaDescripcion = f.codigo.trim() !== "" && f.producto.trim() === "";
        return (
          <div key={f.clave} style={{ display: "grid", gridTemplateColumns: "minmax(70px, 110px) 1fr 72px 34px", gap: 6 }}>
            <input
              className="input"
              placeholder="Código"
              value={f.codigo}
              onChange={(e) => cambiar(f.clave, "codigo", e.target.value)}
              aria-label="Código"
              autoComplete="off"
            />
            <input
              className="input"
              placeholder="Descripción del artículo *"
              value={f.producto}
              onChange={(e) => cambiar(f.clave, "producto", e.target.value)}
              aria-label="Descripción del artículo"
              autoComplete="off"
              style={faltaDescripcion ? { borderColor: "var(--danger)" } : undefined}
            />
            <input
              className="input"
              placeholder="Cant."
              inputMode="decimal"
              value={f.cantidad}
              onChange={(e) => cambiar(f.clave, "cantidad", e.target.value.replace(/[^\d.,]/g, ""))}
              aria-label="Cantidad"
              style={{ textAlign: "right", ...(malaCantidad ? { borderColor: "var(--danger)" } : {}) }}
            />
            <button className="btn-icon" onClick={() => quitar(f.clave)} aria-label="Quitar artículo" title="Quitar">
              <Trash2 size={15} />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        className="btn btn-ghost"
        style={{ alignSelf: "flex-start" }}
        onClick={() => setFilas((prev) => [...prev, filaVacia()])}
      >
        <Plus size={15} /> Agregar artículo
      </button>
    </div>
  );
}

export default function FormularioRechazada({ onClose, onCreada }) {
  // Cliente
  const [textoCliente, setTextoCliente] = useState("");
  const [buscandoCliente, setBuscandoCliente] = useState(false);
  const [clientes, setClientes] = useState(null);
  const [cliente, setCliente] = useState(null);
  // Pedido (opcional)
  const [textoPedido, setTextoPedido] = useState("");
  const [buscandoPedido, setBuscandoPedido] = useState(false);
  const [pedidos, setPedidos] = useState(null);
  const [pedido, setPedido] = useState(null);

  const [filas, setFilas] = useState([filaVacia()]);
  const [observaciones, setObservaciones] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  const buscarCliente = async () => {
    const q = textoCliente.trim();
    if (!q) return;
    setError("");
    setBuscandoCliente(true);
    setClientes(null);
    try {
      const r = await buscarClientesOdoo(q);
      setClientes(r.resultados || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setBuscandoCliente(false);
    }
  };

  const buscarPedido = async () => {
    const q = textoPedido.trim();
    if (!q) return;
    setError("");
    setBuscandoPedido(true);
    setPedidos(null);
    try {
      const r = await buscarPedidosTodos(q);
      const lista = r.resultados || [];
      setPedidos(lista);
      if (lista.length === 1) await elegirPedido(lista[0]);
    } catch (e) {
      setError(e.message);
    } finally {
      setBuscandoPedido(false);
    }
  };

  // Al elegir un pedido, el cliente se completa desde ahí
  const elegirPedido = async (p) => {
    setPedido(p);
    setPedidos(null);
    if (!p.cliente_odoo_id) return;
    try {
      const r = await clienteOdoo(p.cliente_odoo_id);
      if (r.cliente) {
        setCliente(r.cliente);
        setClientes(null);
      }
    } catch (e) {
      setError(`Se eligió el pedido, pero no se pudo traer el cliente: ${e.message}`);
    }
  };

  const filasUsadas = filas.filter(filaEmpezada);
  const filasMal = filasUsadas.filter((f) => !filaValida(f));
  const puedeGuardar = cliente && filasUsadas.length > 0 && filasMal.length === 0 && observaciones.trim() !== "";

  const guardar = async () => {
    if (!cliente) return setError("Elegí el cliente.");
    if (filasUsadas.length === 0) return setError("Cargá al menos un artículo.");
    if (filasMal.length) return setError("Revisá los artículos: falta la descripción o la cantidad.");
    if (!observaciones.trim()) return setError("Escribí en Observaciones por qué se rechaza la devolución.");
    setError("");
    setGuardando(true);
    const items = filasUsadas.map((f) => filaAItem(f, "rechazado"));
    try {
      const obs = observaciones.trim();
      const id = await crearConstancia({ tipo: "rechazada", cliente, items, pedido, observaciones: obs });
      onCreada({
        id,
        tipo: "rechazada",
        estado: "registrada",
        created_at: new Date().toISOString(),
        numero_pedido: pedido?.numero_pedido || null,
        cliente: cliente.cliente,
        cliente_domicilio: cliente.domicilio || null,
        cliente_localidad: cliente.localidad || null,
        observaciones: obs,
        items: items.map((i, k) => ({ ...i, id: k + 1 })),
      });
    } catch (e) {
      setError(e.message);
      setGuardando(false);
    }
  };

  const cerrar = () => !guardando && onClose();

  const listaResultados = (lista, alElegir, render) => (
    <div style={{ border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", marginTop: 8 }}>
      {lista.length === 0 ? (
        <div style={{ padding: 12, fontSize: 13, color: "var(--text-muted)" }}>Sin coincidencias.</div>
      ) : (
        lista.map((x, i) => (
          <button
            key={i}
            type="button"
            onClick={() => alElegir(x)}
            style={{
              display: "block",
              width: "100%",
              textAlign: "left",
              padding: "10px 14px",
              border: "none",
              borderBottom: i < lista.length - 1 ? "1px solid var(--border)" : "none",
              background: "var(--surface)",
              color: "var(--text)",
              cursor: "pointer",
              font: "inherit",
            }}
          >
            {render(x)}
          </button>
        ))
      )}
    </div>
  );

  return (
    <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && cerrar()}>
      <div className="modal" style={{ maxWidth: 720 }}>
        <div className="modal-header">
          <h3 style={{ fontFamily: "Montserrat, sans-serif", fontSize: 16, fontWeight: 700 }}>Nueva devolución rechazada</h3>
          <button className="btn-icon" onClick={cerrar} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {/* Pedido (opcional) */}
          <div className="form-group">
            <label className="form-label">N° de pedido (opcional)</label>
            {pedido ? (
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, fontSize: 13.5 }}>
                <span>
                  <b>#{pedido.numero_pedido}</b> · {limpiarCliente(pedido.cliente) || pedido.cliente}
                </span>
                <button type="button" className="btn btn-ghost" onClick={() => setPedido(null)}>
                  Quitar
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="input"
                    placeholder="Número de pedido"
                    value={textoPedido}
                    onChange={(e) => setTextoPedido(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !buscandoPedido && buscarPedido()}
                    autoComplete="off"
                    style={{ flex: 1 }}
                  />
                  <button className="btn btn-ghost" onClick={buscarPedido} disabled={buscandoPedido || !textoPedido.trim()}>
                    {buscandoPedido ? <span className="spinner" /> : <Search size={15} />} Buscar
                  </button>
                </div>
                {pedidos &&
                  listaResultados(pedidos, elegirPedido, (p) => (
                    <>
                      <b>#{p.numero_pedido}</b> · {limpiarCliente(p.cliente) || p.cliente}
                    </>
                  ))}
              </>
            )}
          </div>

          {/* Cliente (obligatorio) */}
          <div className="form-group">
            <label className="form-label">Cliente *</label>
            {cliente ? (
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
                  <div style={{ fontSize: 15, fontWeight: 700, color: "var(--primary)" }}>{cliente.cliente}</div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 2 }}>
                    {[cliente.domicilio, cliente.localidad].filter(Boolean).join(" · ") || "Sin domicilio en Odoo"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCliente(null)}
                  style={{ background: "none", border: "none", padding: 0, fontSize: 12, color: "var(--primary)", cursor: "pointer", textDecoration: "underline", flexShrink: 0 }}
                >
                  Cambiar
                </button>
              </div>
            ) : (
              <>
                <div style={{ display: "flex", gap: 8 }}>
                  <input
                    className="input"
                    placeholder="Nombre del cliente"
                    value={textoCliente}
                    onChange={(e) => setTextoCliente(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !buscandoCliente && buscarCliente()}
                    autoFocus
                    autoComplete="off"
                    style={{ flex: 1 }}
                  />
                  <button className="btn btn-primary" onClick={buscarCliente} disabled={buscandoCliente || !textoCliente.trim()}>
                    {buscandoCliente ? <span className="spinner" /> : <Search size={15} />} Buscar
                  </button>
                </div>
                {clientes &&
                  listaResultados(
                    clientes,
                    (c) => {
                      setCliente(c);
                      setClientes(null);
                    },
                    (c) => (
                      <>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{c.cliente}</div>
                        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                          {[c.domicilio, c.localidad].filter(Boolean).join(" · ") || "Sin domicilio"}
                        </div>
                      </>
                    ),
                  )}
              </>
            )}
          </div>

          <CampoObservaciones
            valor={observaciones}
            onCambio={setObservaciones}
            obligatorio
            ayuda="por qué se rechaza"
            placeholder="Ej: la mercadería está usada, fuera de plazo, sin embalaje..."
            filas={3}
          />

          <div className="form-group">
            <label className="form-label">Artículos rechazados *</label>
            <ArticulosManuales filas={filas} setFilas={setFilas} />
          </div>

          {error && <div style={errorCaja}>{error}</div>}
        </div>

        <div className="modal-footer">
          <button className="btn btn-ghost" onClick={cerrar}>
            Cancelar
          </button>
          <button className="btn btn-primary" onClick={guardar} disabled={guardando || !puedeGuardar}>
            {guardando ? <span className="spinner" /> : null} Guardar
          </button>
        </div>
      </div>
    </div>
  );
}


