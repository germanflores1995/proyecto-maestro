import { supabase } from "./supabase";

// Cuentas pendientes: clientes que no pueden retirar mercadería por deuda.
// La lista la maneja Caja; Expedición y Ventas solo la leen.
//
//   retiro_bloqueado → no se puede marcar el pedido como entregado
//   debe_abonar      → avisa, pero deja entregar (el cliente paga en caja)

export const LISTAS = {
  retiro_bloqueado: {
    label: "Retiro bloqueado",
    corto: "Retiro bloqueado",
    icono: "⛔",
    color: "var(--danger)",
    fondo: "var(--danger-bg)",
    descripcion: "No se le entrega mercadería hasta que Caja lo saque de la lista.",
    bloquea: true,
  },
  debe_abonar: {
    label: "Debe abonar para retirar",
    corto: "Debe abonar",
    icono: "⚠️",
    color: "var(--warning)",
    fondo: "var(--warning-bg)",
    descripcion: "Puede retirar, pero antes tiene que pasar por caja a abonar.",
    bloquea: false,
  },
};

// Misma regla que normalizar_cliente() en la base. Si una cambia, hay que
// cambiar la otra: de esto depende reconocer los pedidos viejos, que no
// guardan el id de cliente de Odoo.
export const normalizarCliente = (nombre) =>
  String(nombre || "")
    .split(" - [")[0]
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");

export async function cargarCuentasPendientes() {
  const { data, error } = await supabase
    .from("cuentas_pendientes")
    .select("*")
    .order("cliente_nombre");
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function guardarCuentaPendiente({
  cliente_odoo_id,
  cliente_nombre,
  estado,
  domicilio,
  localidad,
  provincia,
  observaciones,
}) {
  const { error } = await supabase.rpc("guardar_cuenta_pendiente", {
    p_cliente_odoo_id: cliente_odoo_id,
    p_cliente_nombre: cliente_nombre,
    p_estado: estado,
    p_domicilio: domicilio || null,
    p_localidad: localidad || null,
    p_provincia: provincia || null,
    p_observaciones: observaciones || null,
  });
  if (error) throw new Error(error.message);
}

export async function sacarCuentaPendiente(cliente_odoo_id, motivo) {
  const { error } = await supabase.rpc("sacar_cuenta_pendiente", {
    p_cliente_odoo_id: cliente_odoo_id,
    p_motivo: motivo || null,
  });
  if (error) throw new Error(error.message);
}

export async function historialCuenta(cliente_odoo_id) {
  const { data, error } = await supabase
    .from("cuentas_pendientes_historial")
    .select("*")
    .eq("cliente_odoo_id", cliente_odoo_id)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(error.message);
  return data ?? [];
}

// Busca el cliente en Odoo. Reusa la función de devoluciones, que ya lee res.partner.
export async function buscarClientesOdoo(texto) {
  const { data, error } = await supabase.functions.invoke("devoluciones-odoo", {
    body: { accion: "clientes", texto },
  });
  if (error) {
    let mensaje = "No se pudo buscar en Odoo.";
    try {
      const cuerpo = await error.context.json();
      if (typeof cuerpo?.error === "string") mensaje = cuerpo.error;
    } catch {
      /* se deja el mensaje general */
    }
    throw new Error(mensaje);
  }
  if (data?.error) throw new Error(data.error);
  return { resultados: data?.resultados ?? [], hayMas: !!data?.hay_mas };
}

// ---------- Enganche con los pedidos ----------

// Índice para buscar rápido, por id de Odoo y por nombre normalizado
export function indiceCuentas(cuentas) {
  const porId = new Map();
  const porNombre = new Map();
  for (const c of cuentas ?? []) {
    porId.set(c.cliente_odoo_id, c);
    if (c.cliente_nombre_norm) porNombre.set(c.cliente_nombre_norm, c);
  }
  return { porId, porNombre, vacio: !cuentas?.length };
}

// Devuelve la cuenta pendiente del cliente de este pedido, o null.
// Por id cuando el pedido lo tiene; por nombre para los pedidos viejos.
export function cuentaDelPedido(pedido, indice) {
  if (!indice || indice.vacio || !pedido) return null;
  if (pedido.cliente_odoo_id) {
    const porId = indice.porId.get(pedido.cliente_odoo_id);
    if (porId) return porId;
  }
  return indice.porNombre.get(normalizarCliente(pedido.cliente_nombre)) ?? null;
}

// Lo mismo, para un cliente que todavía no es pedido (al cargarlo)
export function cuentaDelCliente({ cliente_odoo_id, cliente }, indice) {
  if (!indice || indice.vacio) return null;
  if (cliente_odoo_id) {
    const porId = indice.porId.get(cliente_odoo_id);
    if (porId) return porId;
  }
  return indice.porNombre.get(normalizarCliente(cliente)) ?? null;
}
