import { supabase } from "./supabase";

// Consultas a la base que no se pueden recortar solas.
//
// Por qué existe este archivo: la API de Supabase devuelve como máximo una
// cantidad de filas por consulta (el ajuste «Max rows» del proyecto, 1000 por
// defecto). Si una consulta pide más, la API entrega el tope y NO avisa. Eso nos
// pasó: la app pedía la tabla entera de pedidos y recibía 1000, así que los
// pedidos nuevos no aparecían. Todo lo que pueda devolver muchas filas pasa por
// acá, que las pide por tramos y las junta.

const TRAMO = 500;
// Red de seguridad, para no colgar el navegador si una consulta pide demasiado.
// Al llegar acá devuelve ERROR y no la lista a medias: una lista incompleta que
// se muestra como si estuviera completa es justamente el problema que vinimos a
// arreglar. Si alguna vez salta, la consulta que lo provocó está mal acotada.
const TOPE_DURO = 20000;

// `hacerConsulta` tiene que DEVOLVER una consulta nueva cada vez que se la
// llama (las de Supabase se usan una sola vez). Siempre con un orden estable,
// o los tramos pueden repetir o saltear filas.
export async function traerPorTramos(hacerConsulta) {
  const filas = [];
  let desde = 0;
  while (desde < TOPE_DURO) {
    const { data, error } = await hacerConsulta().range(desde, desde + TRAMO - 1);
    if (error) return { data: null, error };
    const lote = data || [];
    filas.push(...lote);
    // Se avanza por lo que REALMENTE vino, no por el tamaño que pedimos. Si el
    // tope del proyecto fuera menor al tramo, la API devuelve menos filas de las
    // pedidas y avanzar de a TRAMO salteaba las del medio: el mismo error que
    // estamos arreglando, pero escondido acá adentro.
    if (lote.length === 0) break;
    desde += lote.length;
    if (desde >= TOPE_DURO) {
      return {
        data: null,
        error: {
          message:
            `La consulta devolvió más de ${TOPE_DURO} filas. ` +
            "Hay que acotarla por fecha en lugar de traer todo.",
        },
      };
    }
  }
  return { data: filas, error: null };
}

// ---------- Rangos de fecha, siempre en hora de Buenos Aires ----------
// Se arman con el desfasaje escrito a mano (-03:00) para que el resultado no
// dependa de cómo esté puesto el reloj de cada PC.

const pad = (n) => String(n).padStart(2, "0");

// `dia` en formato AAAA-MM-DD. Devuelve [desde, hasta) como ISO.
export function rangoDelDia(dia) {
  const desde = new Date(`${dia}T00:00:00-03:00`);
  const hasta = new Date(desde.getTime() + 24 * 60 * 60 * 1000);
  return [desde.toISOString(), hasta.toISOString()];
}

// `mes` de 1 a 12. Devuelve [desde, hasta) como ISO.
export function rangoDelMes(anio, mes) {
  const sig = mes === 12 ? { anio: anio + 1, mes: 1 } : { anio, mes: mes + 1 };
  return [
    new Date(`${anio}-${pad(mes)}-01T00:00:00-03:00`).toISOString(),
    new Date(`${sig.anio}-${pad(sig.mes)}-01T00:00:00-03:00`).toISOString(),
  ];
}

// ---------- Pedidos entregados de un rango ----------
// Lo usan el calendario de Métricas y el Excel de entregas. Las dos pantallas
// antes leían la lista que la app tenía en memoria, y por eso podían mostrar
// (o exportar) un día incompleto sin que se notara.

const COLUMNAS_ENTREGA =
  "id, numero_pedido, cliente_nombre, vendedor_id, estado, monto, entregado_at";

export async function entregasEntre(desde, hasta) {
  const { data, error } = await traerPorTramos(() =>
    supabase
      .from("pedidos")
      .select(COLUMNAS_ENTREGA)
      .eq("estado", "entregado")
      .gte("entregado_at", desde)
      .lt("entregado_at", hasta)
      .order("entregado_at", { ascending: true })
      .order("id", { ascending: true }),
  );
  if (error) throw new Error(`No se pudieron leer las entregas: ${error.message}`);
  return data;
}

export const entregasDeUnDia = (dia) => entregasEntre(...rangoDelDia(dia));
export const entregasDeUnMes = (anio, mes) => entregasEntre(...rangoDelMes(anio, mes));

// Usuarios activos, para mostrar el nombre del vendedor en esas pantallas
export async function usuariosPorId() {
  const { data, error } = await traerPorTramos(() =>
    supabase.from("usuarios").select("id, nombre").eq("activo", true).order("id"),
  );
  if (error) throw new Error(`No se pudieron leer los usuarios: ${error.message}`);
  return Object.fromEntries((data || []).map((u) => [u.id, u]));
}

// ---------- Totales de entregas ----------
// Los suma la base y vuelve una sola fila, así que no hace falta bajarse los
// pedidos del mes para mostrar un total. El día y el mes se cortan en hora de
// Buenos Aires dentro de la función, igual que el Excel.
// Necesita src/utils/totales_entregas.sql corrido en Supabase.
export async function totalesEntregas(vendedorId = null) {
  const { data, error } = await supabase
    .rpc("totales_entregas", { p_vendedor_id: vendedorId || null })
    .maybeSingle();
  if (error) {
    const falta = /totales_entregas/i.test(error.message || "");
    throw new Error(
      falta
        ? "Falta instalar la función de totales en Supabase (src/utils/totales_entregas.sql)."
        : `No se pudieron calcular los totales: ${error.message}`,
    );
  }
  return {
    montoDiaTodos: Number(data?.monto_dia_todos || 0),
    cantidadDiaTodos: Number(data?.cantidad_dia_todos || 0),
    montoDiaVendedor: Number(data?.monto_dia_vendedor || 0),
    montoMesVendedor: Number(data?.monto_mes_vendedor || 0),
    cantidadMesVendedor: Number(data?.cantidad_mes_vendedor || 0),
  };
}

// ---------- Búsqueda en todo el historial ----------
// La app tiene en memoria solo los últimos días. Esto busca en la tabla completa,
// a pedido, cuando el buscador no encontró nada entre los pedidos cargados.
//
// Son dos consultas simples en lugar de una con "o": el texto lo escribe el
// usuario y puede traer comas o paréntesis, que romperían una condición combinada.
const TOPE_BUSQUEDA = 100;

export async function buscarPedidosEnHistorial(texto) {
  const q = (texto || "").trim().replace(/^#/, "");
  if (q.length < 3) return [];

  const buscarPor = (columna) =>
    supabase
      .from("pedidos")
      .select("*")
      .ilike(columna, `%${q}%`)
      .order("created_at", { ascending: false })
      .limit(TOPE_BUSQUEDA);

  const [porNumero, porCliente] = await Promise.all([
    buscarPor("numero_pedido"),
    buscarPor("cliente_nombre"),
  ]);
  const error = porNumero.error || porCliente.error;
  if (error) throw new Error(`No se pudo buscar en el historial: ${error.message}`);

  const porId = new Map();
  for (const p of [...(porNumero.data || []), ...(porCliente.data || [])]) {
    porId.set(p.id, p);
  }
  return [...porId.values()].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

// El comienzo de hoy, en hora de Buenos Aires, como ISO.
// Lo usa el refresco liviano de la cola de trabajo.
export function inicioDeHoy() {
  const dia = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
  return rangoDelDia(dia)[0];
}
