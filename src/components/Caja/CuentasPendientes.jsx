import { useState } from "react";
import { AlertTriangle, Ban, Check, Search, Trash2, X } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { useCuentasPendientes } from "../../hooks/useCuentasPendientes";
import {
  LISTAS,
  buscarClientesOdoo,
  guardarCuentaPendiente,
  sacarCuentaPendiente,
} from "../../lib/cuentasPendientes";
import { formatearFechaHora } from "../../utils/helpers";

const CSS = `
.cp-barra { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin-bottom: 18px; }
.cp-barra .input { min-width: 280px; }
.cp-solapas { display: flex; gap: 0; border-bottom: 2px solid var(--border); margin-bottom: 16px; }
.cp-solapa {
  background: none; border: none; cursor: pointer; padding: 9px 2px 10px; margin-right: 26px;
  font-size: 14px; font-weight: 600; color: var(--text-secondary); border-bottom: 2px solid transparent;
}
.cp-solapa.on { color: var(--primary); border-bottom-color: var(--primary); }
.cp-solapa .n { font-size: 12px; opacity: .7; margin-left: 5px; }
.cp-ficha {
  border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin-bottom: 9px;
  display: flex; gap: 14px; align-items: flex-start; flex-wrap: wrap;
}
.cp-ficha.bloq { border-left: 4px solid var(--danger); }
.cp-ficha.abon { border-left: 4px solid var(--warning); }
.cp-nombre { font-weight: 700; font-size: 14.5px; }
.cp-dato { font-size: 12.5px; color: var(--text-secondary); margin-top: 2px; }
.cp-acciones { margin-left: auto; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.cp-vacio { color: var(--text-muted); font-size: 13.5px; padding: 22px 2px; }
.cp-res { border: 1px solid var(--border); border-radius: 10px; margin-bottom: 8px; padding: 11px 13px; }
.cp-res-acc { display: flex; gap: 8px; margin-top: 9px; flex-wrap: wrap; }
.cp-ya { font-size: 12.5px; color: var(--warning); font-weight: 600; }
@media (max-width: 720px) { .cp-acciones { margin-left: 0; width: 100%; } }
`;

export default function CuentasPendientes() {
  const { perfil, esAdmin } = useAuth();
  const { cuentas, recargar } = useCuentasPendientes();
  const puedeEditar = esAdmin || perfil?.rol === "caja";

  const [solapa, setSolapa] = useState("retiro_bloqueado");
  const [texto, setTexto] = useState("");
  const [buscando, setBuscando] = useState(false);
  const [resultados, setResultados] = useState(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [trabajando, setTrabajando] = useState(null);
  const [confirmarBaja, setConfirmarBaja] = useState(null);

  const deLista = (estado) => cuentas.filter((c) => c.estado === estado);

  const buscar = async (e) => {
    e?.preventDefault();
    const q = texto.trim();
    if (q.length < 3) {
      setError("Escribí al menos 3 letras del nombre del cliente.");
      return;
    }
    setBuscando(true);
    setError("");
    setAviso("");
    try {
      const { resultados: r, hayMas } = await buscarClientesOdoo(q);
      setResultados({ lista: r, hayMas });
      if (!r.length) setError("No se encontró ningún cliente con ese nombre en Odoo.");
    } catch (err) {
      setError(err.message);
      setResultados(null);
    } finally {
      setBuscando(false);
    }
  };

  const agregar = async (cliente, estado) => {
    setTrabajando(cliente.cliente_odoo_id);
    setError("");
    try {
      await guardarCuentaPendiente({
        cliente_odoo_id: cliente.cliente_odoo_id,
        cliente_nombre: cliente.cliente,
        estado,
        domicilio: cliente.domicilio,
        localidad: cliente.ciudad || cliente.localidad,
        provincia: cliente.provincia,
      });
      await recargar();
      setSolapa(estado);
      setAviso(`${cliente.cliente} quedó en «${LISTAS[estado].label}».`);
      setResultados(null);
      setTexto("");
    } catch (err) {
      setError(err.message);
    } finally {
      setTrabajando(null);
    }
  };

  const mover = async (c, estado) => {
    setTrabajando(c.cliente_odoo_id);
    setError("");
    try {
      await guardarCuentaPendiente({
        cliente_odoo_id: c.cliente_odoo_id,
        cliente_nombre: c.cliente_nombre,
        estado,
        domicilio: c.domicilio,
        localidad: c.localidad,
        provincia: c.provincia,
      });
      await recargar();
      setAviso(`${c.cliente_nombre} pasó a «${LISTAS[estado].label}».`);
    } catch (err) {
      setError(err.message);
    } finally {
      setTrabajando(null);
    }
  };

  const sacar = async (c) => {
    setTrabajando(c.cliente_odoo_id);
    setError("");
    try {
      await sacarCuentaPendiente(c.cliente_odoo_id, "Cuenta regularizada");
      await recargar();
      setAviso(`${c.cliente_nombre} salió de la lista: ya puede retirar.`);
      setConfirmarBaja(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setTrabajando(null);
    }
  };

  const lista = deLista(solapa);

  return (
    <div>
      <style>{CSS}</style>

      {puedeEditar && (
        <>
          <form className="cp-barra" onSubmit={buscar}>
            <div style={{ flex: 1 }}>
              <label className="form-label">Buscar el cliente en Odoo</label>
              <input
                className="input"
                style={{ width: "100%" }}
                placeholder="Nombre del cliente (mínimo 3 letras)"
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
              />
            </div>
            <button className="btn btn-primary" type="submit" disabled={buscando}>
              {buscando ? <span className="spinner" /> : <Search size={15} />} Buscar
            </button>
            {resultados && (
              <button className="btn btn-ghost" type="button" onClick={() => { setResultados(null); setTexto(""); }}>
                <X size={15} /> Cerrar
              </button>
            )}
          </form>

          {resultados && (
            <div style={{ marginBottom: 20 }}>
              {resultados.lista.map((r) => {
                const ya = cuentas.find((c) => c.cliente_odoo_id === r.cliente_odoo_id);
                return (
                  <div key={r.cliente_odoo_id} className="cp-res">
                    <div className="cp-nombre">{r.cliente}</div>
                    {r.domicilio && <div className="cp-dato">{r.domicilio}</div>}
                    {(r.ciudad || r.provincia) && (
                      <div className="cp-dato">{[r.ciudad, r.provincia].filter(Boolean).join(" · ")}</div>
                    )}
                    {ya ? (
                      <div className="cp-ya" style={{ marginTop: 8 }}>
                        Ya está en «{LISTAS[ya.estado].label}»
                      </div>
                    ) : (
                      <div className="cp-res-acc">
                        <button
                          className="btn btn-ghost"
                          onClick={() => agregar(r, "retiro_bloqueado")}
                          disabled={trabajando === r.cliente_odoo_id}
                        >
                          <Ban size={15} /> Retiro bloqueado
                        </button>
                        <button
                          className="btn btn-ghost"
                          onClick={() => agregar(r, "debe_abonar")}
                          disabled={trabajando === r.cliente_odoo_id}
                        >
                          <AlertTriangle size={15} /> Debe abonar
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {resultados.hayMas && (
                <p className="cp-dato">Hay más resultados. Escribí el nombre más completo.</p>
              )}
            </div>
          )}
        </>
      )}

      {error && (
        <div style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 8, background: "var(--danger-bg)", color: "var(--danger)", fontSize: 13 }}>
          {error}
        </div>
      )}
      {aviso && !error && (
        <div style={{ marginBottom: 14, padding: "10px 12px", borderRadius: 8, background: "var(--success-bg)", color: "var(--success)", fontSize: 13 }}>
          {aviso}
        </div>
      )}

      <div className="cp-solapas">
        {Object.entries(LISTAS).map(([key, l]) => (
          <button
            key={key}
            className={`cp-solapa${solapa === key ? " on" : ""}`}
            onClick={() => setSolapa(key)}
          >
            {l.label}
            <span className="n">{deLista(key).length}</span>
          </button>
        ))}
      </div>

      <p className="cp-dato" style={{ marginBottom: 14 }}>{LISTAS[solapa].descripcion}</p>

      {!lista.length ? (
        <p className="cp-vacio">No hay clientes en esta lista.</p>
      ) : (
        lista.map((c) => {
          const otra = solapa === "retiro_bloqueado" ? "debe_abonar" : "retiro_bloqueado";
          return (
            <div key={c.cliente_odoo_id} className={`cp-ficha ${solapa === "retiro_bloqueado" ? "bloq" : "abon"}`}>
              <div style={{ minWidth: 240 }}>
                <div className="cp-nombre">{c.cliente_nombre}</div>
                {c.domicilio && <div className="cp-dato">{c.domicilio}</div>}
                {(c.localidad || c.provincia) && (
                  <div className="cp-dato">{[c.localidad, c.provincia].filter(Boolean).join(" · ")}</div>
                )}
                <div className="cp-dato" style={{ marginTop: 4 }}>
                  Desde {formatearFechaHora(c.created_at)}
                  {c.creado_por_nombre ? ` · ${c.creado_por_nombre}` : ""}
                </div>
              </div>
              {puedeEditar && (
                <div className="cp-acciones">
                  {confirmarBaja === c.cliente_odoo_id ? (
                    <>
                      <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                        ¿Regularizó la cuenta y ya puede retirar?
                      </span>
                      <button className="btn btn-ghost" onClick={() => setConfirmarBaja(null)}>No</button>
                      <button
                        className="btn btn-primary"
                        onClick={() => sacar(c)}
                        disabled={trabajando === c.cliente_odoo_id}
                      >
                        {trabajando === c.cliente_odoo_id ? <span className="spinner" /> : <Check size={15} />} Sí, sacarlo
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="btn btn-ghost"
                        onClick={() => mover(c, otra)}
                        disabled={trabajando === c.cliente_odoo_id}
                        title={`Pasarlo a «${LISTAS[otra].label}»`}
                      >
                        Pasar a {LISTAS[otra].corto}
                      </button>
                      <button
                        className="btn btn-ghost"
                        onClick={() => setConfirmarBaja(c.cliente_odoo_id)}
                        title="El cliente regularizó: sacarlo de la lista"
                      >
                        <Trash2 size={15} /> Sacar de la lista
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
