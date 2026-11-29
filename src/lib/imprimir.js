// Impresión de comprobantes (nota de crédito, orden de cambio, devolución rechazada)
// con el mismo encabezado que la hoja de pedido de Odoo.

const EMPRESA = "Distribuidora Maestro SRL";
const TZ = "America/Argentina/Buenos_Aires";

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export const fechaHoraImpresion = (f) =>
  new Date(f || Date.now())
    .toLocaleString("es-AR", {
      timeZone: TZ,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    })
    .replace(",", "");

const CSS = `
/* Margen 0: así el navegador no agrega su propio encabezado y pie (fecha, título, dirección, páginas) */
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; }
body { font-family: "Lato", "Segoe UI", Arial, sans-serif; color: #333; font-size: 11.5px;
       padding: 11mm 11mm 22mm; }

/* Encabezado como la hoja de Odoo */
.fila1 { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.empresa { font-size: 15px; font-weight: 700; color: #111; }
.sello { display: inline-block; padding: 2px 9px; border: 1.5px solid; border-radius: 3px;
         font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.sello-pendiente { color: #b45309; border-color: #b45309; }
.sello-realizada { color: #15803d; border-color: #15803d; }
.sello-rechazada { color: #b91c1c; border-color: #b91c1c; }
.sello-anulada { color: #6b7280; border-color: #6b7280; }
.titulo { text-align: center; font-size: 12.5px; color: #111; margin: 10px 0 12px; }
.fila2 { display: flex; justify-content: space-between; align-items: flex-start; gap: 24px; }
.fila2 .izq { flex: 1; min-width: 0; }
.fila2 .izq div { margin-bottom: 6px; line-height: 1.45; }
.fila2 .der { text-align: right; white-space: nowrap; }
.fila2 .der div { margin-bottom: 6px; }
.oscuro { color: #111; }

/* Tabla */
h3 { font-size: 11px; margin: 14px 0 2px; text-transform: uppercase; letter-spacing: 0.04em; color: #111; }
table { width: 100%; border-collapse: collapse; font-size: inherit; margin-top: 10px; }
th { font-weight: 700; color: #111; padding: 6px 6px; text-align: center; border-top: 1px solid #ddd; border-bottom: 1px solid #ddd; }
td { padding: 6px 6px; border-bottom: 1px solid #e3e3e3; vertical-align: top; }
td.n, th.n { text-align: right; white-space: nowrap; }
td.c { text-align: center; }
.tot td { border-bottom: none; color: #111; }
.tot td.n:first-child { text-align: right; }

/* Observación, responsable y firmas */
.obs { margin-top: 18px; }
.obs .v { color: #111; font-weight: 700; white-space: pre-wrap; margin-top: 3px; }
.responsable { margin-top: 34px; }
.responsable span { display: inline-block; width: 300px; border-bottom: 1px solid #333; margin-left: 6px; }
.firmas { margin-top: 70px; display: flex; justify-content: space-between; gap: 40px; }
.firmas.una { justify-content: flex-end; }
.firmas div { width: 260px; border-top: 1px solid #333; text-align: center; padding-top: 5px; }

/* Pie */
.pie { position: fixed; bottom: 8mm; left: 11mm; right: 11mm; display: grid; grid-template-columns: 1fr auto 1fr;
       color: #555; font-size: 10px; }
.pie span:last-child { text-align: right; }
`;

/**
 * datos: {
 *   titulo: "NOTA DE CRÉDITO", numero, fecha (de creación),
 *   archivo: "nota_de_credito"            → nombre sugerido al guardar en PDF (se le suma el número)
 *   estado: { texto, clase }              → sello: clase pendiente | realizada | rechazada | anulada
 *   pedido, cliente, domicilio, localidad,
 *   secciones: [{ titulo?, columnas: [{ t, n?, ancho? }], filas: [[...]], totales?: [[etiqueta, valor]] }],
 *   observaciones,
 *   firmas: ["Firma y aclaración del cliente", ...],
 *   responsable: bool                      → renglón «Responsable: ____» para completar a mano
 * }
 */
export function imprimirComprobante(datos) {
  const titulo = `${datos.titulo} # ${datos.numero}`;
  const archivo = `${datos.archivo || "comprobante"}_${datos.numero}`;
  const firmas = datos.firmas || [];
  const domicilio = [datos.domicilio, datos.localidad].filter(Boolean).join(" - ");

  const secciones = (datos.secciones || [])
    .map(
      (s) => `
    ${s.titulo ? `<h3>${esc(s.titulo)}</h3>` : ""}
    <table>
      <thead><tr>${s.columnas
        .map((c) => `<th${c.ancho ? ` style="width:${c.ancho}"` : ""}>${esc(c.t)}</th>`)
        .join("")}</tr></thead>
      <tbody>
        ${s.filas
          .map(
            (f) => `<tr>${f.map((v, i) => `<td class="${s.columnas[i]?.n ? "n" : ""}">${esc(v)}</td>`).join("")}</tr>`,
          )
          .join("")}
        ${(s.totales || [])
          .map(
            ([e, v]) =>
              `<tr class="tot"><td colspan="${s.columnas.length - 1}" class="n">${esc(e)}</td><td class="n">${esc(v)}</td></tr>`,
          )
          .join("")}
      </tbody>
    </table>`,
    )
    .join("");

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(archivo)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Lato:wght@400;700&display=swap" rel="stylesheet">
<style>${CSS}</style></head><body>
  <div class="fila1">
    <div>${
      datos.estado?.texto
        ? `<span class="sello sello-${esc(datos.estado.clase)}">${esc(datos.estado.texto)}</span>`
        : ""
    }</div>
    <div class="empresa">${EMPRESA}</div>
  </div>
  <div class="titulo">${esc(titulo)}</div>
  <div class="fila2">
    <div class="izq">
      <div>Cliente: <span class="oscuro">${esc(datos.cliente || "—")}</span></div>
      <div>Domicilio: <span class="oscuro">${esc(domicilio || "—")}</span></div>
      ${datos.pedido ? `<div>Pedido: <span class="oscuro"># ${esc(datos.pedido)}</span></div>` : ""}
    </div>
    <div class="der">
      <div>DOCUMENTO SIN VALOR FISCAL</div>
      <div>Fecha Creación: <span class="oscuro">${esc(fechaHoraImpresion(datos.fecha))}</span></div>
    </div>
  </div>
  ${secciones}
  ${
    datos.observaciones
      ? `<div class="obs"><div>Observación:</div><div class="v">${esc(datos.observaciones)}</div></div>`
      : ""
  }
  ${datos.responsable ? `<div class="responsable">Responsable:<span></span></div>` : ""}
  ${
    firmas.length
      ? `<div class="firmas${firmas.length === 1 ? " una" : ""}">${firmas.map((f) => `<div>${esc(f)}</div>`).join("")}</div>`
      : ""
  }
  <div class="pie">
    <span>Fecha: ${esc(fechaHoraImpresion())}</span>
    <span>${esc(titulo)}</span>
    <span>${EMPRESA}</span>
  </div>
</body></html>`;

  const marco = document.createElement("iframe");
  marco.setAttribute("aria-hidden", "true");
  marco.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(marco);
  const ventana = marco.contentWindow;
  const doc = ventana.document;
  doc.open();
  doc.write(html);
  doc.close();

  let impreso = false;
  const imprimir = () => {
    if (impreso) return;
    impreso = true;
    // Algunos navegadores usan el título de la página como nombre del PDF: se cambia mientras se imprime
    const tituloAnterior = document.title;
    document.title = archivo;
    const restaurar = () => {
      document.title = tituloAnterior;
    };
    try {
      ventana.addEventListener("afterprint", restaurar);
      ventana.focus();
      ventana.print();
    } catch (e) {
      console.error("No se pudo imprimir:", e);
    }
    setTimeout(restaurar, 1500);
    setTimeout(() => marco.remove(), 60000);
  };

  // Se espera la letra (Lato, como la hoja de Odoo); si tarda o no hay internet, se imprime igual
  setTimeout(imprimir, 2500);
  ventana.addEventListener("load", () => {
    try {
      if (doc.fonts?.ready) doc.fonts.ready.then(() => setTimeout(imprimir, 50));
      else setTimeout(imprimir, 100);
    } catch {
      setTimeout(imprimir, 100);
    }
  });
}
