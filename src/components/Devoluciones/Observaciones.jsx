import { MessageSquareText } from "lucide-react";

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

export function BloqueObservaciones({ texto }) {
  if (!texto) return null;
  return (
    <div className="obs-bloque">
      <style>{CSS}</style>
      <div className="obs-bloque-t">
        <MessageSquareText size={14} /> Observaciones
      </div>
      <div className="obs-bloque-v">{texto}</div>
    </div>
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
