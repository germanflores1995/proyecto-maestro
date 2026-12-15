import { MessageSquareText, Save } from "lucide-react";

// Observaciones bien visibles en toda la sección Devoluciones:
//  <CampoObservaciones>  → para escribir (formularios)
//  <BloqueObservaciones> → para leer (detalles)
//  <IconoObservaciones>  → marca en las listas cuando un registro tiene observaciones

const CSS = `
.obs-campo { border: 1px solid var(--primary); background: var(--primary-subtle); border-radius: 10px; padding: 10px 12px; margin-bottom: 16px; }
.obs-campo label { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--primary); margin-bottom: 6px; }
.obs-campo label small { font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--text-secondary); font-size: 12px; }
.obs-campo textarea { width: 100%; background: var(--surface); resize: vertical; min-height: 56px; }
.obs-bloque { border-left: 4px solid var(--primary); background: var(--primary-subtle); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; font-size: 13.5px; }
.obs-bloque-t { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--primary); margin-bottom: 3px; }
.obs-bloque-v { white-space: pre-wrap; word-break: break-word; }
.obs-bloque-pie { margin-top: 4px; font-size: 11.5px; color: var(--text-muted); }
.obs-caja { border: 1px solid var(--border); border-left: 4px solid var(--primary); border-radius: 8px; padding: 10px 12px; margin-bottom: 14px; }
.obs-caja-t { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; color: var(--primary); margin-bottom: 6px; }
.obs-caja textarea { width: 100%; background: var(--surface); resize: vertical; min-height: 52px; }
.obs-caja-acciones { display: flex; align-items: center; gap: 10px; margin-top: 8px; flex-wrap: wrap; }
.obs-caja-aviso { font-size: 12px; color: var(--text-muted); }
.obs-celda { color: var(--text-secondary); display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.obs-celda-vacia { color: var(--text-muted); }
`;

export function CampoObservaciones({ valor, onCambio, obligatorio, ayuda, placeholder, filas = 2 }) {
  return (
    <div className="obs-campo">
      <style>{CSS}</style>
      <label>
        <MessageSquareText size={15} /> Observaciones {obligatorio ? "*" : <small>(opcional)</small>}
        {ayuda ? <small>· {ayuda}</small> : null}
      </label>
      <textarea
        className="input"
        placeholder={placeholder || "Dejá acá cualquier aclaración"}
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        rows={filas}
        maxLength={1000}
        aria-label="Observaciones"
      />
    </div>
  );
}

export function BloqueObservaciones({ texto, titulo = "Observaciones", pie }) {
  if (!texto) return null;
  return (
    <div className="obs-bloque">
      <style>{CSS}</style>
      <div className="obs-bloque-t">
        <MessageSquareText size={14} /> {titulo}
      </div>
      <div className="obs-bloque-v">{texto}</div>
      {pie ? <div className="obs-bloque-pie">{pie}</div> : null}
    </div>
  );
}

// Bloque editable: se lee y se corrige en el mismo lugar.
// Quien solo puede leer recibe `soloLectura` y ve el texto sin el botón de guardar.
export function ObservacionesEditables({
  titulo = "Observaciones",
  placeholder = "Dejá acá cualquier aclaración",
  valor,
  onCambio,
  onGuardar,
  guardando,
  guardado,
  error,
  pie,
  soloLectura,
  filas = 2,
}) {
  if (soloLectura) return <BloqueObservaciones texto={valor} titulo={titulo} pie={pie} />;
  return (
    <div className="obs-caja">
      <style>{CSS}</style>
      <div className="obs-caja-t">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <MessageSquareText size={14} /> {titulo}
        </span>
        {pie ? <span style={{ textTransform: "none", letterSpacing: 0, fontWeight: 600, color: "var(--text-muted)" }}>{pie}</span> : null}
      </div>
      <textarea
        className="input"
        placeholder={placeholder}
        value={valor}
        onChange={(e) => onCambio(e.target.value)}
        rows={filas}
        maxLength={1000}
        aria-label={titulo}
      />
      <div className="obs-caja-acciones">
        <button className="btn btn-ghost" onClick={onGuardar} disabled={guardando}>
          {guardando ? <span className="spinner" /> : <Save size={15} />} Guardar observaciones
        </button>
        {error ? <span className="obs-caja-aviso" style={{ color: "var(--danger)" }}>{error}</span> : null}
        {!error && guardado ? <span className="obs-caja-aviso" style={{ color: "var(--success)" }}>Guardado.</span> : null}
      </div>
    </div>
  );
}

// El cuadro propio de Caja en las notas de crédito: el mismo bloque, con su título
export function ObservacionesCaja(props) {
  return (
    <ObservacionesEditables
      titulo="Observaciones de Caja"
      placeholder="Lo que Caja necesite dejar anotado sobre esta nota"
      {...props}
    />
  );
}

export function IconoObservaciones({ texto }) {
  if (!texto) return null;
  return (
    <span title={texto} aria-label="Tiene observaciones" style={{ color: "var(--primary)", marginLeft: 6, verticalAlign: "-2px", display: "inline-flex" }}>
      <MessageSquareText size={14} />
    </span>
  );
}

// Celda de tabla: el texto en una línea, completo al apuntar con el mouse
export function CeldaObservaciones({ texto }) {
  return (
    <>
      <style>{CSS}</style>
      <span className={`obs-celda${texto ? "" : " obs-celda-vacia"}`} title={texto || ""}>
        {texto || "—"}
      </span>
    </>
  );
}
