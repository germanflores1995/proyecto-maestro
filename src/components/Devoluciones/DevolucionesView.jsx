import { useState } from "react";
import { Plus, Printer } from "lucide-react";
import { useAuth } from "../../contexts/AuthContext";
import { pesos } from "../../lib/notasCredito";
import ListaNotasCredito, { CSS_NC } from "./ListaNotasCredito";
import FormularioNotaCredito from "./FormularioNotaCredito";
import { imprimirNotaCredito } from "./DetalleNotaCredito";
import ListaConstancias from "./ListaConstancias";
import FormularioCambio from "./FormularioCambio";
import FormularioRechazada from "./FormularioRechazada";
import { imprimirConstancia, TIPOS_CONSTANCIA } from "./DetalleConstancia";

// Devoluciones: notas de crédito, cambios de mercadería, pendientes de entrega,
// devoluciones rechazadas y la vista de Caja.
// Por ahora, en prueba: solo el administrador.

const SECCIONES = [
  { key: "notas", label: "Notas de crédito", boton: "Nueva nota de crédito" },
  { key: "cambios", label: "Cambios", boton: "Nuevo cambio" },
  { key: "pendientes", label: "Pendientes de entrega", boton: "Nuevo pendiente de entrega" },
  { key: "rechazadas", label: "Rechazadas", boton: "Nueva rechazada" },
  { key: "caja", label: "Caja", boton: null },
];

const DESCRIPCION = {
  notas: "Notas de crédito de pedidos ya entregados. Caja las hace en Odoo y las marca como realizadas.",
  cambios: "Cambios por la misma mercadería. Quedan pendientes hasta que se confirma que se hicieron.",
  pendientes:
    "Mercadería de un pedido ya facturado que el cliente todavía no se llevó. Queda pendiente hasta que se confirma la entrega.",
  rechazadas: "Devoluciones que no se aceptaron, con el motivo y lugar para las firmas del cliente y del responsable.",
  caja: "Notas de crédito para hacer en Odoo. Tocá una para ver el detalle y marcarla como realizada.",
};

const CSS_SECCIONES = `
.dv-secciones { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 16px; }
.dv-sec { padding: 8px 14px; border-radius: 999px; border: 1px solid var(--border); background: var(--surface); color: var(--text-secondary); font-size: 13px; font-weight: 600; cursor: pointer; font-family: inherit; }
.dv-sec-activa { background: var(--primary); border-color: var(--primary); color: #fff; }
.dv-ok { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
@media (max-width: 640px) {
  .dv-secciones { display: grid; grid-template-columns: repeat(2, 1fr); }
  .dv-sec { padding: 9px 6px; }
}
`;

export default function DevolucionesView() {
  const { esAdmin } = useAuth();
  const [seccion, setSeccion] = useState("notas");
  const [formulario, setFormulario] = useState(null); // "notas" | "cambios" | "pendientes" | "rechazadas"
  const [recargarKey, setRecargarKey] = useState(0);
  const [creado, setCreado] = useState(null); // { tipo, registro }

  if (!esAdmin) return null;

  const actual = SECCIONES.find((s) => s.key === seccion);

  const alCrear = (tipo) => (registro) => {
    setFormulario(null);
    setCreado({ tipo, registro });
    setRecargarKey((k) => k + 1);
  };

  const textoCreado = () => {
    if (!creado) return "";
    const r = creado.registro;
    if (creado.tipo === "notas")
      return `Nota de crédito #${r.id} cargada · ${r.cliente} · ${pesos(r.total)}. Quedó pendiente para Caja.`;
    const t = TIPOS_CONSTANCIA[r.tipo];
    return `${t.nombre} #${r.id} guardad${t.o} · ${r.cliente}.${
      r.tipo === "cambio"
        ? " Quedó pendiente hasta confirmar que se realizó."
        : r.tipo === "pendiente_entrega"
          ? " Quedó pendiente hasta confirmar la entrega."
          : ""
    }`;
  };

  const imprimirCreado = () => {
    if (!creado) return;
    if (creado.tipo === "notas") imprimirNotaCredito(creado.registro);
    else imprimirConstancia(creado.registro);
  };

  return (
    <div className="mp-pagina">
      <style>{CSS_NC + CSS_SECCIONES}</style>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
        <div>
          <h2 className="mp-titulo">Devoluciones</h2>
          <p style={{ color: "var(--text-secondary)", fontSize: 13.5, marginTop: 3 }}>{DESCRIPCION[seccion]}</p>
        </div>
        {actual.boton && (
          <button
            className="btn btn-primary"
            onClick={() => {
              setCreado(null);
              setFormulario(seccion);
            }}
          >
            <Plus size={15} /> {actual.boton}
          </button>
        )}
      </div>

      <div className="dv-secciones" role="tablist">
        {SECCIONES.map((s) => (
          <button
            key={s.key}
            role="tab"
            aria-selected={seccion === s.key}
            className={`dv-sec${seccion === s.key ? " dv-sec-activa" : ""}`}
            onClick={() => {
              setSeccion(s.key);
              setCreado(null);
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {creado && (
        <div className="nc-ok dv-ok">
          <span>{textoCreado()}</span>
          <button className="btn btn-ghost" onClick={imprimirCreado}>
            <Printer size={15} /> Imprimir
          </button>
        </div>
      )}

      {seccion === "notas" && <ListaNotasCredito key="gestion" modo="gestion" recargarKey={recargarKey} />}
      {seccion === "caja" && <ListaNotasCredito key="caja" modo="caja" recargarKey={recargarKey} />}
      {seccion === "cambios" && <ListaConstancias key="cambio" tipo="cambio" recargarKey={recargarKey} />}
      {seccion === "pendientes" && (
        <ListaConstancias key="pendiente_entrega" tipo="pendiente_entrega" recargarKey={recargarKey} />
      )}
      {seccion === "rechazadas" && <ListaConstancias key="rechazada" tipo="rechazada" recargarKey={recargarKey} />}

      {formulario === "notas" && <FormularioNotaCredito onClose={() => setFormulario(null)} onCreada={alCrear("notas")} />}
      {formulario === "cambios" && <FormularioCambio onClose={() => setFormulario(null)} onCreada={alCrear("cambios")} />}
      {formulario === "pendientes" && (
        <FormularioCambio
          tipo="pendiente_entrega"
          onClose={() => setFormulario(null)}
          onCreada={alCrear("pendientes")}
        />
      )}
      {formulario === "rechazadas" && (
        <FormularioRechazada onClose={() => setFormulario(null)} onCreada={alCrear("rechazadas")} />
      )}
    </div>
  );
}
