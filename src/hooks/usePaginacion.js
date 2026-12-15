import { useEffect, useMemo, useState } from "react";

// Cuántos pedidos entran en una página.
// Es un solo número: si las listas quedan cortas o largas, se cambia acá.
export const POR_PAGINA = 30;

// Corta una lista en páginas.
//
// `clave` es lo que, al cambiar, vuelve a la primera página: la pestaña, el
// filtro, el texto buscado. Sin eso, alguien parado en la página 5 cambia de
// pestaña y ve una lista vacía sin entender por qué.
export function usePaginacion(lista, clave = "", porPagina = POR_PAGINA) {
  const [pagina, setPagina] = useState(1);
  const total = lista.length;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));

  useEffect(() => {
    setPagina(1);
  }, [clave]);

  // Si la lista se achicó (se entregó un pedido, cambió un filtro) y la página
  // actual ya no existe, se retrocede en lugar de mostrar el vacío.
  useEffect(() => {
    if (pagina > totalPaginas) setPagina(totalPaginas);
  }, [pagina, totalPaginas]);

  // Se acota por los dos lados: por arriba porque la lista pudo achicarse, y
  // por abajo porque un 0 daría un recorte negativo y la página saldría vacía.
  const paginaSegura = Math.min(Math.max(1, pagina), totalPaginas);
  const desde = (paginaSegura - 1) * porPagina;
  const porcion = useMemo(
    () => lista.slice(desde, desde + porPagina),
    [lista, desde, porPagina],
  );

  return {
    porcion,
    pagina: paginaSegura,
    setPagina,
    totalPaginas,
    total,
    desde,
    hasta: Math.min(desde + porPagina, total),
    hayVariasPaginas: totalPaginas > 1,
  };
}
