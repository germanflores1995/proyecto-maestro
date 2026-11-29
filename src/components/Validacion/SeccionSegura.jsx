import { Component, Suspense } from "react";

// Protege una parte de la app: si algo falla al mostrarla (un error en la pantalla,
// un archivo que no carga después de una actualización), en vez de quedar la pantalla
// en blanco se muestra un aviso y el resto de la aplicación sigue funcionando.
//
//   <SeccionSegura nombre="Pedidos">...</SeccionSegura>             → aviso en el lugar de la sección
//   <SeccionSegura nombre="Nuevo pedido" onCerrar={fn}>             → aviso en una ventana, con «Cerrar»
//   <SeccionSegura nombre="La aplicación" pantallaCompleta>         → aviso a pantalla completa
//   <SeccionSegura nombre="Avisos" silencioso>                      → si falla, no muestra nada

class Limite extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(`Error en «${this.props.nombre}»:`, error, info?.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    const { nombre, onCerrar, pantallaCompleta, silencioso } = this.props;
    if (silencioso) return null;
    const detalle = String(this.state.error?.message || this.state.error || "");
    // Después de publicar una versión nueva, el navegador puede tener archivos viejos: hay que recargar
    const archivoViejo = /dynamically imported module|Loading chunk|Failed to fetch|Importing a module script/i.test(detalle);

    const tarjeta = (
      <div className="card" style={{ padding: 22, textAlign: "center", maxWidth: 480, width: "100%" }}>
        <div style={{ fontSize: 28, marginBottom: 6 }}>⚠️</div>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
          {nombre ? `«${nombre}» no está disponible en este momento` : "Esta sección no está disponible en este momento"}
        </div>
        <p style={{ fontSize: 13, color: "var(--text-secondary)", marginBottom: 14 }}>
          {archivoViejo
            ? "Hay una versión nueva de la aplicación. Recargá la página para seguir."
            : "Probá de nuevo. Si sigue igual, consultá al administrador."}
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          {onCerrar && (
            <button className="btn btn-ghost" onClick={onCerrar}>
              Cerrar
            </button>
          )}
          {!archivoViejo && !pantallaCompleta && (
            <button className="btn btn-ghost" onClick={() => this.setState({ error: null })}>
              Reintentar
            </button>
          )}
          <button className="btn btn-primary" onClick={() => window.location.reload()}>
            Recargar página
          </button>
        </div>
        {detalle && (
          <details style={{ marginTop: 14, fontSize: 11.5, color: "var(--text-muted)", textAlign: "left" }}>
            <summary style={{ cursor: "pointer" }}>Detalle para el administrador</summary>
            <div style={{ marginTop: 6, wordBreak: "break-word" }}>{detalle}</div>
          </details>
        )}
      </div>
    );

    if (onCerrar) {
      return (
        <div className="modal-overlay" onClick={(e) => e.target === e.currentTarget && onCerrar()}>
          {tarjeta}
        </div>
      );
    }
    return (
      <div
        style={{
          padding: 24,
          display: "flex",
          justifyContent: "center",
          alignItems: pantallaCompleta ? "center" : "flex-start",
          minHeight: pantallaCompleta ? "100vh" : undefined,
          marginTop: pantallaCompleta ? 0 : 40,
          background: pantallaCompleta ? "var(--bg)" : undefined,
        }}
      >
        {tarjeta}
      </div>
    );
  }
}

export default function SeccionSegura({ nombre, onCerrar, pantallaCompleta, silencioso, children }) {
  return (
    <Limite nombre={nombre} onCerrar={onCerrar} pantallaCompleta={pantallaCompleta} silencioso={silencioso}>
      <Suspense
        fallback={
          <div style={{ display: "flex", justifyContent: "center", padding: 60 }}>
            <span className="spinner" style={{ width: 24, height: 24 }} />
          </div>
        }
      >
        {children}
      </Suspense>
    </Limite>
  );
}
