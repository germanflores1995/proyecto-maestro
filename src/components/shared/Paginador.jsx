import { ChevronLeft, ChevronRight } from "lucide-react";

// Barra de páginas. No se dibuja si entra todo en una sola.
export default function Paginador({ pagina, totalPaginas, total, desde, hasta, onPagina, que = "pedidos" }) {
  if (totalPaginas <= 1) return null;

  const ir = (n) => onPagina(Math.max(1, Math.min(totalPaginas, n)));

  // Hasta siete páginas se muestran todas; con más, solo las de alrededor,
  // para que la barra no se desarme en el celular.
  const numeros = [];
  if (totalPaginas <= 7) {
    for (let n = 1; n <= totalPaginas; n++) numeros.push(n);
  } else {
    const cerca = [1, 2, pagina - 1, pagina, pagina + 1, totalPaginas - 1, totalPaginas]
      .filter((n) => n >= 1 && n <= totalPaginas)
      .sort((a, b) => a - b);
    let anterior = 0;
    for (const n of cerca) {
      if (n === anterior) continue;
      if (n - anterior > 1) numeros.push("...");
      numeros.push(n);
      anterior = n;
    }
  }

  const btn = {
    minWidth: 34,
    height: 34,
    padding: "0 9px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--surface)",
    color: "var(--text)",
    fontSize: 13,
    fontWeight: 600,
    fontFamily: "inherit",
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  };
  const activo = {
    ...btn,
    background: "var(--primary)",
    borderColor: "var(--primary)",
    color: "#fff",
    cursor: "default",
  };
  const apagado = { ...btn, opacity: 0.45, cursor: "not-allowed" };

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        flexWrap: "wrap",
        marginTop: 14,
      }}
    >
      <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
        Mostrando {desde + 1}–{hasta} de {total} {que}
      </span>

      <div style={{ display: "flex", alignItems: "center", gap: 5, flexWrap: "wrap" }}>
        <button
          style={pagina === 1 ? apagado : btn}
          onClick={() => ir(pagina - 1)}
          disabled={pagina === 1}
          aria-label="Página anterior"
        >
          <ChevronLeft size={16} />
        </button>

        {numeros.map((n, i) =>
          n === "..." ? (
            <span key={`p${i}`} style={{ color: "var(--text-muted)", padding: "0 2px" }}>
              …
            </span>
          ) : (
            <button
              key={n}
              style={n === pagina ? activo : btn}
              onClick={() => ir(n)}
              aria-label={`Página ${n}`}
              aria-current={n === pagina ? "page" : undefined}
            >
              {n}
            </button>
          ),
        )}

        <button
          style={pagina === totalPaginas ? apagado : btn}
          onClick={() => ir(pagina + 1)}
          disabled={pagina === totalPaginas}
          aria-label="Página siguiente"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
