import { supabase } from "./supabase";

// Llama a la función de Odoo para devoluciones (solo lectura)
export async function llamarDevolucionesOdoo(body) {
  const { data, error } = await supabase.functions.invoke("devoluciones-odoo", { body });
  if (error) {
    let mensaje = "No se pudo consultar Odoo.";
    if (error.context?.status === 404) {
      mensaje = "La función «devoluciones-odoo» todavía no está instalada en Supabase.";
    }
    try {
      const cuerpo = await error.context.json();
      if (typeof cuerpo?.error === "string") mensaje = cuerpo.error;
    } catch {
      /* se deja el mensaje general */
    }
    throw new Error(mensaje);
  }
  if (data?.error) throw new Error(typeof data.error === "string" ? data.error : "Error de Odoo");
  return data;
}

// Nombres de los estados de Odoo, para mostrarlos en los resultados de la búsqueda
export const ESTADOS_ODOO = {
  draft: "Presupuesto",
  sent: "Presupuesto enviado",
  sale: "Pedido de venta",
  sale_control: "Control de venta",
  in_deposit: "En depósito",
  sold: "Vendido",
  done: "Bloqueado",
  cancel: "Cancelado",
};
export const etiquetaEstadoOdoo = (estado) => ESTADOS_ODOO[estado] || estado || "sin estado";

// Pedidos desde los que se puede cargar una devolución: «Vendido» y «Control de venta»
// (a veces el pedido ya salió hace días y todavía no lo pasaron a «Vendido»).
export const buscarPedidosVendidos = (texto) => llamarDevolucionesOdoo({ accion: "buscar", texto });
// Pedidos en cualquier estado (no cancelados), para la devolución rechazada
export const buscarPedidosTodos = (texto) => llamarDevolucionesOdoo({ accion: "buscar", texto, todos: true });
export const buscarClientesOdoo = (texto) => llamarDevolucionesOdoo({ accion: "clientes", texto });
export const clienteOdoo = (id) => llamarDevolucionesOdoo({ accion: "cliente", id });
export const detallePedidoOdoo = (odoo_id) => llamarDevolucionesOdoo({ accion: "detalle", odoo_id });

// Lista de notas de crédito con sus productos
export async function cargarNotasCredito() {
  const { data, error } = await supabase
    .from("notas_credito")
    .select("*, items:notas_credito_items(*)")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(`No se pudieron leer las notas de crédito: ${error.message}`);
  return (data || []).map((n) => ({
    ...n,
    items: [...(n.items || [])].sort((a, b) => a.id - b.id),
  }));
}

// Cuánto ya se devolvió de cada línea de un pedido (sin contar notas anuladas)
export async function devueltoPorLinea(pedidoOdooId) {
  const { data, error } = await supabase
    .from("notas_credito")
    .select("id, estado, items:notas_credito_items(linea_odoo_id, cantidad)")
    .eq("pedido_odoo_id", pedidoOdooId)
    .neq("estado", "anulada");
  if (error) throw new Error(`No se pudieron leer las devoluciones anteriores: ${error.message}`);
  const mapa = {};
  (data || []).forEach((n) =>
    (n.items || []).forEach((i) => {
      mapa[i.linea_odoo_id] = (mapa[i.linea_odoo_id] || 0) + Number(i.cantidad);
    }),
  );
  return { mapa, notasAnteriores: (data || []).length };
}

export async function crearNotaCredito({ pedido, items, observaciones }) {
  const { data, error } = await supabase.rpc("crear_nota_credito", {
    p_pedido_odoo_id: pedido.odoo_id,
    p_numero_pedido: pedido.numero_pedido,
    p_cliente: pedido.cliente,
    p_items: items,
    p_domicilio: pedido.domicilio || null,
    p_localidad: pedido.localidad || null,
    p_observaciones: observaciones || null,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Observaciones que escribe Caja sobre una nota de crédito (campo aparte del de quien la carga)
// Corregir o completar las observaciones con las que se cargó la nota.
// Distinto de guardarObservacionesCaja: ese es el cuadro propio de Caja.
// Necesita src/utils/devoluciones_v8.sql.
export async function guardarObservacionesNota(id, texto) {
  const { error } = await supabase.rpc("guardar_observaciones_nota", {
    p_id: id,
    p_texto: texto || null,
  });
  if (error) {
    const falta = /guardar_observaciones_nota/i.test(error.message || "");
    throw new Error(
      falta
        ? "Falta instalar la función en Supabase (src/utils/devoluciones_v8.sql)."
        : error.message,
    );
  }
}

export async function guardarObservacionesCaja(id, texto) {
  const { error } = await supabase.rpc("guardar_observaciones_caja", { p_id: id, p_texto: texto || null });
  if (error) throw new Error(error.message);
}

// ---------- Retorno de mercadería al stock de Odoo ----------
// Mueve stock en Odoo. NO crea la nota de crédito contable: eso lo hace Caja a mano.
// La función nunca lanza del lado del servidor: contesta { ok, ... } o { ok:false, error }.
async function llamarRetornoStock(body) {
  const { data, error } = await supabase.functions.invoke("retorno-stock-odoo", { body });
  if (error) {
    let mensaje = "No se pudo hablar con Odoo.";
    if (error.context?.status === 404) {
      mensaje = "La función «retorno-stock-odoo» todavía no está instalada en Supabase.";
    }
    try {
      const cuerpo = await error.context.json();
      if (typeof cuerpo?.error === "string") mensaje = cuerpo.error;
    } catch {
      /* se deja el mensaje general */
    }
    return { ok: false, error: mensaje };
  }
  if (!data) return { ok: false, error: "Odoo no contestó nada." };
  return data;
}

// Solo lectura: qué se devolvería y qué problemas hay. No escribe en Odoo.
export const revisarRetornoStock = (notaId) => llamarRetornoStock({ accion: "revisar", nota_id: notaId });

// Escribe en Odoo: crea la devolución y la valida.
export const devolverStockOdoo = (notaId) => llamarRetornoStock({ accion: "devolver", nota_id: notaId });

// Marca el retorno como hecho SIN tocar Odoo: para las devoluciones que ya se
// hicieron a mano. Reintentarlas en Odoo crearía una segunda devolución.
export async function marcarRetornoManual(id, detalle) {
  const { error } = await supabase.rpc("marcar_retorno_manual", { p_id: id, p_detalle: detalle || null });
  if (error) throw new Error(error.message);
}

// Una nota cuenta como devuelta si tiene remito de Odoo o si se marcó a mano
export const retornoHecho = (nota) => !!(nota?.retorno_picking_id || nota?.retorno_manual);

export async function marcarNotaRealizada(id) {
  const { error } = await supabase.rpc("marcar_nota_credito_realizada", { p_id: id });
  if (error) throw new Error(error.message);
}

export async function anularNotaCredito(id) {
  const { error } = await supabase.rpc("anular_nota_credito", { p_id: id });
  if (error) throw new Error(error.message);
}

// Cálculo de una línea devuelta, igual que la hoja de Odoo:
// Desc. = P.U. × cantidad × % descuento ; Total = total de la línea (con IVA) proporcional a la cantidad
export function calcularLinea(linea, cantidad) {
  const proporcion = linea.cantidad ? cantidad / linea.cantidad : 0;
  return {
    descuento: redondear((linea.precio_unitario * cantidad * (linea.descuento_pct || 0)) / 100),
    total: redondear(linea.total * proporcion),
  };
}

export const redondear = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const fmtPesos = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
export const pesos = (n) => (n === null || n === undefined ? "—" : fmtPesos.format(Number(n)));

// Precio unitario con hasta 4 decimales, como lo imprime Odoo
const fmtUnitario = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
export const pesosUnitario = (n) => (n === null || n === undefined ? "—" : fmtUnitario.format(Number(n)));

export const cantidadTexto = (n) =>
  Number(n).toLocaleString("es-AR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

// ---------- Cambios de mercadería y devoluciones rechazadas ----------

export async function cargarConstancias(tipo) {
  const { data, error } = await supabase
    .from("constancias_devolucion")
    .select("*, items:constancias_devolucion_items(*)")
    .eq("tipo", tipo)
    .order("created_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(`No se pudieron leer los registros: ${error.message}`);
  return (data || []).map((c) => ({ ...c, items: [...(c.items || [])].sort((a, b) => a.id - b.id) }));
}

export async function crearConstancia({ tipo, cliente, items, pedido, observaciones }) {
  const { data, error } = await supabase.rpc("crear_constancia_devolucion", {
    p_tipo: tipo,
    p_cliente: cliente.cliente,
    p_items: items,
    p_pedido_odoo_id: pedido?.odoo_id || null,
    p_numero_pedido: pedido?.numero_pedido || null,
    p_cliente_odoo_id: cliente.cliente_odoo_id || null,
    p_domicilio: cliente.domicilio || null,
    p_localidad: cliente.localidad || null,
    p_observaciones: observaciones || null,
  });
  if (error) throw new Error(error.message);
  return data;
}

// Corregir o completar las observaciones de un cambio, un pendiente de entrega
// o una devolución rechazada. Necesita src/utils/devoluciones_v7.sql.
export async function guardarObservacionesConstancia(id, texto) {
  const { error } = await supabase.rpc("guardar_observaciones_constancia", {
    p_id: id,
    p_texto: texto || null,
  });
  if (error) {
    const falta = /guardar_observaciones_constancia/i.test(error.message || "");
    throw new Error(
      falta
        ? "Falta instalar la función en Supabase (src/utils/devoluciones_v7.sql)."
        : error.message,
    );
  }
}

export async function marcarConstanciaRealizada(id) {
  const { error } = await supabase.rpc("marcar_constancia_realizada", { p_id: id });
  if (error) throw new Error(error.message);
}

export async function anularConstancia(id) {
  const { error } = await supabase.rpc("anular_constancia_devolucion", { p_id: id });
  if (error) throw new Error(error.message);
}
