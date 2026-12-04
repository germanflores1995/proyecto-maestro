// Retorno de mercadería al stock de Odoo, a partir de una nota de crédito de la app.
// La pueden usar "admin" y "encargado_expedicion": son los que reciben la mercadería.
//
// Esto MUEVE STOCK en Odoo. NO crea la nota de crédito contable: eso lo sigue
// haciendo Caja a mano y se marca con «Marcar como realizada» en la app.
//
// Acciones:
//   { accion: "revisar",  nota_id }  → SOLO LECTURA. Qué se devolvería y qué problemas hay.
//   { accion: "devolver", nota_id }  → crea la devolución en Odoo y la valida.
//
// Cómo devuelve (por nota):
//   1) Toma la nota en la base (reserva: dos clics simultáneos no mandan dos devoluciones).
//   2) Busca, para cada artículo de la nota, los movimientos YA HECHOS de las entregas
//      del pedido cuya línea de venta coincida. Los más recientes primero, hasta cubrir
//      la cantidad de la nota. Si no alcanza, esa línea no se devuelve y se reporta.
//   3) Crea un stock.return.picking por cada entrega de origen y lo confirma.
//   4) Reserva y valida cada devolución creada.
//   5) Guarda el remito en la nota. Desde ahí, el botón no vuelve a correr.
//
// Nunca lanza hacia afuera: siempre contesta 200 con { ok, ... } o { ok: false, error }.
// Si Odoo contesta algo que no entendemos, se devuelve el texto de Odoo y no se fuerza nada.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, x-client-info, apikey",
};

const ODOO_URL = "https://live.distribuidoramaestro.com";
const ODOO_DB = "live";
const ODOO_LOGIN = "expedicion";
const ODOO_PASSWORD = Deno.env.get("ODOO_API_KEY");

const ROLES_PERMITIDOS = ["admin", "encargado_expedicion"];

// ---------------------------------------------------------------------------
// La devolución automática en Odoo está DESACTIVADA.
//
// Por qué: el asistente de devolución de este Odoo (stock.return.picking) está
// personalizado. Le mandamos la línea correcta —el movimiento y la cantidad que
// corresponden— y su módulo igual responde «No se seleccionaron líneas para
// devolver», un mensaje que no existe en el Odoo estándar. Valida algo que solo
// conoce quien escribió ese módulo.
//
// Esto mueve stock: insistir a ciegas puede crear mercadería que no existe y eso
// no se descubre hasta el recuento. Así que el retorno se hace a mano en Odoo y
// después se registra en la app con «Ya se devolvió a mano», que deja el mismo
// rastro y mantiene la garantía de que no se devuelve dos veces.
//
// Para reactivarla hace falta UN dato de quien mantiene el módulo de Odoo: qué
// condición comprueba su create_returns (un campo propio en la línea, un estado,
// un permiso). Con eso, poner esto en true y ajustar crearDevolucion es corto.
// La acción "revisar" sigue funcionando: es de solo lectura y guía la carga manual.
// ---------------------------------------------------------------------------
const DEVOLUCION_AUTOMATICA = false;
const TOLERANCIA = 0.0001;

function responder(cuerpo: unknown, status = 200) {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function odooCall(service: string, method: string, args: any[]) {
  const res = await fetch(`${ODOO_URL}/jsonrpc`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      method: "call",
      params: { service, method, args },
      id: Math.floor(Math.random() * 1000),
    }),
  });
  return res.json();
}

const NADA_QUE_RESERVAR = /nothing to check the availability for/i;

// Odoo devuelve un id de varias formas: un número, un par [id, nombre] (many2one),
// o una acción { res_id }. Antes esto se pasaba tal cual a la base y un par [id, nombre]
// terminaba en una columna integer, que lo rechaza. Acá se reduce a un entero o a null.
function idDeOdoo(valor: unknown, profundidad = 0): number | null {
  if (profundidad > 4) return null;
  if (typeof valor === "number") return Number.isInteger(valor) && valor > 0 ? valor : null;
  if (typeof valor === "string") {
    const n = Number(valor);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  if (Array.isArray(valor)) return idDeOdoo(valor[0], profundidad + 1);
  if (valor && typeof valor === "object") {
    const o = valor as Record<string, unknown>;
    for (const clave of ["res_id", "id", "picking_id"]) {
      if (clave in o) {
        const r = idDeOdoo(o[clave], profundidad + 1);
        if (r) return r;
      }
    }
  }
  return null;
}

function mensajeOdoo(r: any, accion = "leer el pedido"): string {
  const msg: string = r?.error?.data?.message || r?.error?.message || "Error de Odoo";
  if (/access|acceso|permission|permiso/i.test(msg)) {
    return `El usuario de Odoo «${ODOO_LOGIN}» no tiene permiso para ${accion}. (${msg})`;
  }
  return msg;
}

type Ejecutar = (modelo: string, metodo: string, args: any[], kwargs?: Record<string, unknown>) => Promise<any>;

// ==== NUCLEO (lógica pura: no habla con Odoo ni con la base) ====

type ItemNota = { linea_odoo_id: number; codigo: string | null; producto: string; cantidad: number };
type MovHecho = {
  id: number; picking_id: number; sale_line_id: number; producto: string;
  entregado: number;   // lo que salió en esta entrega
  devuelto: number;    // lo que ya volvió por devoluciones anteriores
  disponible: number;  // entregado - devuelto: lo único que se puede devolver ahora
  uom_id: number | null; product_id: number;
};
type Reparto = { move_id: number; picking_id: number; product_id: number; uom_id: number | null; cantidad: number };
type PlanLinea = {
  linea_odoo_id: number;
  producto: string;
  codigo: string | null;
  pedida: number;
  cubierta: number;
  reparto: Reparto[];
  problema: string | null;
};

const redondear = (n: number) => Math.round(n * 10000) / 10000;

// Reparte la cantidad de cada artículo de la nota entre los movimientos ya hechos
// de su línea de venta, los más recientes primero. No inventa: si no alcanza, lo dice.
function armarPlan(items: ItemNota[], movimientos: MovHecho[]): PlanLinea[] {
  // Más reciente primero: en Odoo un id de movimiento más alto es posterior
  const porLinea = new Map<number, MovHecho[]>();
  for (const m of [...movimientos].sort((a, b) => b.id - a.id)) {
    const lista = porLinea.get(m.sale_line_id) ?? [];
    lista.push(m);
    porLinea.set(m.sale_line_id, lista);
  }

  return items.map((it) => {
    const pedida = redondear(Number(it.cantidad) || 0);
    const disponibles = porLinea.get(it.linea_odoo_id) ?? [];
    const base: PlanLinea = {
      linea_odoo_id: it.linea_odoo_id,
      producto: it.producto,
      codigo: it.codigo,
      pedida,
      cubierta: 0,
      reparto: [],
      problema: null,
    };

    if (!disponibles.length) {
      return {
        ...base,
        problema: "En Odoo no queda nada por devolver de este artículo: o no se entregó en este pedido, o ya se devolvió todo.",
      };
    }

    let falta = pedida;
    const reparto: Reparto[] = [];
    for (const m_de of disponibles) {
      if (falta <= TOLERANCIA) break;
      const toma = Math.min(falta, m_de.disponible);
      if (toma <= TOLERANCIA) continue;
      reparto.push({
        move_id: m_de.id,
        picking_id: m_de.picking_id,
        product_id: m_de.product_id,
        uom_id: m_de.uom_id,
        cantidad: redondear(toma),
      });
      falta = redondear(falta - toma);
    }

    const cubierta = redondear(reparto.reduce((a, r) => a + r.cantidad, 0));
    if (falta > TOLERANCIA) {
      const libre = redondear(disponibles.reduce((a, m_de) => a + m_de.disponible, 0));
      const yaVolvio = redondear(disponibles.reduce((a, m_de) => a + m_de.devuelto, 0));
      return {
        ...base,
        cubierta,
        reparto: [],
        problema: yaVolvio > TOLERANCIA
          ? `La nota devuelve ${pedida} y en Odoo solo quedan ${libre} por devolver (ya se devolvieron ${yaVolvio} antes). No se devuelve nada de este artículo.`
          : `La nota devuelve ${pedida} y en Odoo solo figuran ${libre} entregados. No se devuelve nada de este artículo.`,
      };
    }
    return { ...base, cubierta, reparto };
  });
}

// Agrupa el reparto por entrega de origen: un asistente de devolución por entrega
function agruparPorEntrega(plan: PlanLinea[]): Map<number, Reparto[]> {
  const grupos = new Map<number, Reparto[]>();
  for (const l of plan) {
    for (const r of l.reparto) {
      const lista = grupos.get(r.picking_id) ?? [];
      lista.push(r);
      grupos.set(r.picking_id, lista);
    }
  }
  return grupos;
}
// ==== FIN NUCLEO ====


// Lee del pedido en Odoo los movimientos YA HECHOS de sus entregas de salida,
// más las devoluciones (entradas) que el pedido ya tenga, para poder avisar.
async function leerPedido(ex: Ejecutar, pedidoOdooId: number) {
  const rOrden = await ex("sale.order", "read", [[pedidoOdooId]], {
    fields: ["name", "state", "picking_ids"],
  });
  if (rOrden.error) return { error: mensajeOdoo(rOrden) } as const;
  const orden = rOrden.result?.[0];
  if (!orden) return { error: "El pedido no está en Odoo." } as const;

  const ids: number[] = orden.picking_ids ?? [];
  if (!ids.length) return { error: "El pedido no tiene ninguna entrega en Odoo." } as const;

  const rPick = await ex("stock.picking", "search_read", [[["id", "in", ids]]], {
    fields: ["name", "state", "picking_type_code", "origin"],
  });
  if (rPick.error) return { error: mensajeOdoo(rPick, "leer las entregas") } as const;
  const pickings: any[] = rPick.result ?? [];

  const salidasHechas = pickings.filter((p) => p.picking_type_code === "outgoing" && p.state === "done");
  // Entradas ya existentes en el pedido: posibles devoluciones anteriores
  const entradas = pickings
    .filter((p) => p.picking_type_code === "incoming" && p.state !== "cancel")
    .map((p) => ({ id: p.id, name: p.name, state: p.state }));

  if (!salidasHechas.length) {
    return {
      error: "El pedido no tiene ninguna entrega validada en Odoo, así que no hay mercadería que volver.",
    } as const;
  }

  const rMov = await ex("stock.move", "search_read", [[
    ["picking_id", "in", salidasHechas.map((p) => p.id)],
    ["state", "=", "done"],
  ]], {
    fields: ["picking_id", "product_id", "product_uom", "product_uom_qty", "quantity_done", "sale_line_id"],
  });
  if (rMov.error) return { error: mensajeOdoo(rMov, "leer los movimientos de stock") } as const;

  const crudos = (rMov.result ?? []).filter((m: any) => idDeOdoo(m.sale_line_id));

  // Lo que ya volvió por devoluciones anteriores. Odoo marca cada movimiento de
  // retorno con "origin_returned_move_id" apuntando al movimiento original, así que
  // acá se pregunta exactamente lo mismo que mira Odoo cuando arma su asistente.
  // Sin esto se intenta devolver más de lo disponible y la devolución queda sin líneas.
  const devueltoPorMov: Record<number, number> = {};
  if (crudos.length) {
    const rRet = await ex("stock.move", "search_read", [[
      ["origin_returned_move_id", "in", crudos.map((m: any) => m.id)],
      ["state", "=", "done"],
    ]], { fields: ["origin_returned_move_id", "product_uom_qty", "quantity_done"] });
    // Si esta consulta falla no se sigue a ciegas: devolver de más es peor que no devolver.
    if (rRet.error) return { error: mensajeOdoo(rRet, "leer las devoluciones anteriores") } as const;
    for (const r of rRet.result ?? []) {
      const origen = idDeOdoo(r.origin_returned_move_id);
      if (!origen) continue;
      devueltoPorMov[origen] = (devueltoPorMov[origen] ?? 0) + Number(r.quantity_done ?? r.product_uom_qty ?? 0);
    }
  }

  const movimientos: MovHecho[] = crudos
    .map((m: any) => {
      const entregado = Number(m.quantity_done ?? m.product_uom_qty ?? 0);
      const devuelto = Number(devueltoPorMov[m.id] ?? 0);
      return {
        id: m.id,
        picking_id: idDeOdoo(m.picking_id),
        sale_line_id: idDeOdoo(m.sale_line_id) as number,
        producto: m.product_id?.[1] ?? "Producto",
        product_id: idDeOdoo(m.product_id) as number,
        uom_id: idDeOdoo(m.product_uom),
        entregado,
        devuelto,
        disponible: redondear(entregado - devuelto),
      };
    })
    .filter((m: MovHecho) => m.disponible > TOLERANCIA && m.picking_id && m.product_id);

  const nombres: Record<number, string> = {};
  for (const p of pickings) nombres[p.id] = p.name;

  return { orden, pickings, salidasHechas, entradas, movimientos, nombres, error: null } as const;
}

// Lee la definición del asistente de devolución en este Odoo. Solo lectura.
// Hace falta porque este Odoo está personalizado: su asistente puede pedir campos
// que el Odoo estándar no tiene, y sin saber cuáles son no se puede completar bien.
async function camposDelAsistente(ex: Ejecutar) {
  const resumir = (campos: Record<string, any>) =>
    Object.entries(campos)
      .map(([nombre, d]) => ({
        campo: nombre,
        tipo: d?.type,
        obligatorio: !!d?.required,
        etiqueta: d?.string,
        ...(d?.relation ? { relacion: d.relation } : {}),
        ...(d?.selection ? { opciones: d.selection.map((o: any) => o?.[0]).slice(0, 12) } : {}),
      }))
      .filter((c) => !["create_uid", "write_uid", "create_date", "write_date", "display_name", "__last_update"].includes(c.campo));

  const salida: Record<string, unknown> = {};
  for (const modelo of ["stock.return.picking", "stock.return.picking.line"]) {
    const r = await ex(modelo, "fields_get", [[], ["type", "string", "required", "relation", "selection"]]);
    salida[modelo] = r.error ? { error: mensajeOdoo(r, `leer los campos de ${modelo}`) } : resumir(r.result ?? {});
  }
  // Los métodos del asistente: si tiene uno propio en lugar de create_returns, se ve acá
  const rm = await ex("stock.return.picking", "fields_get", [["id"], ["type"]]);
  salida._lectura_ok = !rm.error;
  return salida;
}

// Crea en Odoo la devolución de UNA entrega, con las líneas y cantidades indicadas,
// y devuelve el id del remito de entrada creado.
async function crearDevolucion(ex: Ejecutar, pickingOrigen: number, lineas: Reparto[]) {
  const contexto = {
    active_id: pickingOrigen,
    active_ids: [pickingOrigen],
    active_model: "stock.picking",
  };
  const porMovimiento = new Map(lineas.map((l) => [l.move_id, l.cantidad]));

  // 1) El asistente, con la entrega de origen y nada más.
  const rc = await ex("stock.return.picking", "create", [{ picking_id: pickingOrigen }], { context: contexto });
  if (rc.error) throw new Error(mensajeOdoo(rc, "abrir el asistente de devolución"));
  const wizard = rc.result as number;

  // 2) NO se usa el "onchange" de Odoo para armar las líneas. Su respuesta devuelve los
  //    campos relacionales como pares [id, nombre], y escribir eso de vuelta hace que
  //    Odoo intente meter el nombre en una columna integer de su propia base
  //    ("invalid input syntax for type integer"). Nunca se le reenvía a Odoo algo leído
  //    de un onchange: a un write van solo valores simples.
  //
  //    En cambio se mira qué líneas dejó Odoo al crear el asistente. Muchas versiones
  //    las completan solas en default_get, y esas ya tienen descontados los retornos
  //    anteriores.

  // 3) Qué líneas quedaron realmente en el asistente
  const rW = await ex("stock.return.picking", "read", [[wizard]], { fields: ["product_return_moves"] });
  if (rW.error) throw new Error(mensajeOdoo(rW, "leer las líneas de la devolución"));
  const idsLinea: number[] = rW.result?.[0]?.product_return_moves ?? [];

  if (idsLinea.length) {
    // Odoo armó las líneas: solo ponemos las cantidades. Lo que no está en la nota
    // va en cero, que es como Odoo entiende «esto no se devuelve».
    const rL = await ex("stock.return.picking.line", "read", [idsLinea], { fields: ["move_id", "quantity"] });
    if (rL.error) throw new Error(mensajeOdoo(rL, "leer las líneas de la devolución"));

    let puestas = 0;
    for (const l of rL.result ?? []) {
      const movimiento = idDeOdoo(l.move_id);
      const pedida = porMovimiento.get(movimiento) ?? 0;
      // Nunca por encima de lo que Odoo dice que queda disponible en esa línea
      const tope = Number(l.quantity ?? 0);
      const cantidad = pedida > 0 ? Math.min(pedida, tope > 0 ? tope : pedida) : 0;
      if (cantidad > TOLERANCIA) puestas++;
      const wl = await ex("stock.return.picking.line", "write", [[l.id], { quantity: cantidad }], { context: contexto });
      if (wl.error) throw new Error(mensajeOdoo(wl, "poner las cantidades a devolver"));
    }
    if (!puestas) {
      throw new Error(
        "Odoo no deja devolver ninguno de estos artículos en esta entrega: ya se devolvieron antes o la entrega no los admite. Revisá las devoluciones anteriores del pedido en Odoo.",
      );
    }
  } else {
    // Odoo no armó ninguna línea: se arman a mano con lo disponible que ya calculamos.
    // Solo valores simples: enteros, números y booleanos. Nada de pares [id, nombre].
    const aCrear = lineas
      .filter((l) => l.cantidad > TOLERANCIA && Number.isInteger(l.product_id) && Number.isInteger(l.move_id))
      .map((l) => [0, 0, {
        product_id: l.product_id,
        quantity: Number(l.cantidad),
        move_id: l.move_id,
        to_refund: true,
        ...(Number.isInteger(l.uom_id) ? { uom_id: l.uom_id } : {}),
      }]);
    if (!aCrear.length) {
      throw new Error("No quedó ningún artículo con cantidad por devolver en esta entrega.");
    }
    let wr = await ex("stock.return.picking", "write", [[wizard], { product_return_moves: aCrear }], { context: contexto });
    // Algunas versiones no tienen «uom_id» en la línea del asistente: se reintenta sin él
    if (wr.error && /uom_id/i.test(String(wr.error?.data?.message || ""))) {
      const sinUom = aCrear.map((c: any) => [0, 0, { ...c[2], uom_id: undefined }]);
      wr = await ex("stock.return.picking", "write", [[wizard], { product_return_moves: sinUom }], { context: contexto });
    }
    if (wr.error) throw new Error(mensajeOdoo(wr, "preparar las líneas de la devolución"));
  }

  // 4) Confirmar. Si Odoo igual dice que no hay líneas, se devuelve su mensaje tal cual:
  //    no se fuerza nada, porque forzar una devolución mete stock que no existe.
  // Qué quedó realmente en el asistente justo antes de confirmar. Si Odoo rechaza,
  // esto va en el mensaje: sin saber qué se le mandó, el error no se puede diagnosticar.
  let comoQuedo = "";
  const rFin = await ex("stock.return.picking.line", "search_read", [[["wizard_id", "=", wizard]]], {
    fields: ["move_id", "product_id", "quantity", "to_refund"],
  });
  if (!rFin.error) {
    const l = (rFin.result ?? []).map(
      (x: any) => `mov ${idDeOdoo(x.move_id)}=${x.quantity}${x.to_refund === false ? " (sin reembolso)" : ""}`,
    );
    comoQuedo = ` · Se le mandaron ${l.length} línea(s): ${l.join(", ") || "ninguna"}`;
  }

  const rr = await ex("stock.return.picking", "create_returns", [[wizard]], { context: contexto });
  if (rr.error) throw new Error(mensajeOdoo(rr, "confirmar la devolución") + comoQuedo);

  const nuevoId = idDeOdoo(rr.result);
  if (!nuevoId) {
    throw new Error(
      `Odoo confirmó la devolución pero no devolvió un número de remito que se pueda leer (${JSON.stringify(rr.result)?.slice(0, 200)}). Es probable que la devolución EXISTA en Odoo: revisala a mano antes de reintentar.`,
    );
  }
  return nuevoId;
}

// Reserva y valida el remito de devolución recién creado (los botones
// «Comprobar disponibilidad» y «Validar» de Odoo).
async function validarDevolucion(ex: Ejecutar, pickingId: number) {
  const rA = await ex("stock.picking", "action_assign", [[pickingId]]);
  // Si no hay nada que reservar, no es un error: se sigue a validar.
  if (rA.error && !NADA_QUE_RESERVAR.test(String(rA.error?.data?.message || ""))) {
    throw new Error(mensajeOdoo(rA, "comprobar la disponibilidad de la devolución"));
  }

  const rV = await ex("stock.picking", "button_validate", [[pickingId]]);
  if (rV.error) throw new Error(mensajeOdoo(rV, "validar la devolución"));

  const res = rV.result;
  if (res === true || res === null || res === undefined) return;

  // Odoo pide confirmar la «transferencia inmediata»
  if (res && typeof res === "object" && res.res_model === "stock.immediate.transfer") {
    const ctx = res.context ?? {};
    const rc = await ex("stock.immediate.transfer", "create", [{}], { context: ctx });
    if (rc.error) throw new Error(mensajeOdoo(rc, "validar la devolución"));
    const rp = await ex("stock.immediate.transfer", "process", [[rc.result]], { context: ctx });
    if (rp.error) throw new Error(mensajeOdoo(rp, "validar la devolución"));
    if (rp.result === true || rp.result === null || rp.result === undefined) return;
  }
  throw new Error(
    `Odoo pidió un paso adicional al validar la devolución (${res?.res_model ?? "desconocido"}). El remito quedó creado pero sin validar: revisalo a mano en Odoo.`,
  );
}


serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return responder({ ok: false, error: "Method not allowed" }, 405);

  // Se declara acá arriba para poder dejar el error anotado en la nota si algo falla
  let cliente: any = null;
  let notaId: number | null = null;
  let tomada = false;

  try {
    // ---- 1) Quién llama ----
    const authHeader = req.headers.get("Authorization") ?? "";
    const jwt = authHeader.replace(/^Bearer\s+/i, "");
    if (!jwt) return responder({ ok: false, error: "Falta iniciar sesión." }, 401);

    cliente = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: u, error: errUser } = await cliente.auth.getUser(jwt);
    if (errUser || !u?.user) return responder({ ok: false, error: "Sesión inválida." }, 401);
    const { data: perfil } = await cliente.from("usuarios").select("rol, activo").eq("id", u.user.id).single();
    if (!perfil || !perfil.activo || !ROLES_PERMITIDOS.includes(perfil.rol)) {
      return responder(
        { ok: false, error: "Devolver mercadería al stock es solo para administración y encargado de expedición." },
        403,
      );
    }

    // ---- 2) Datos de entrada ----
    const cuerpo = await req.json().catch(() => ({}));
    const accion = cuerpo?.accion;
    notaId = Number(cuerpo?.nota_id);
    if (accion !== "revisar" && accion !== "devolver") {
      return responder({ ok: false, error: "Acción no válida." }, 400);
    }
    if (!Number.isInteger(notaId) || notaId <= 0) {
      return responder({ ok: false, error: "Falta la nota de crédito." }, 400);
    }

    // ---- 3) La nota, siempre leída de la base (nunca de lo que mandó la pantalla) ----
    const { data: nota, error: errNota } = await cliente
      .from("notas_credito")
      .select("id, pedido_odoo_id, numero_pedido, cliente, estado, retorno_picking_id, retorno_picking_nombre, retorno_manual, items:notas_credito_items(linea_odoo_id, codigo, producto, cantidad)")
      .eq("id", notaId)
      .single();
    if (errNota || !nota) {
      return responder({ ok: false, error: "No se pudo leer la nota de crédito." }, 404);
    }
    // Si ya está devuelta, se corta acá: no se consulta Odoo ni se ofrece devolver.
    if (nota.retorno_picking_id || nota.retorno_manual) {
      return responder({
        ok: true,
        ya_hecho: true,
        remito: nota.retorno_picking_id
          ? nota.retorno_picking_nombre || String(nota.retorno_picking_id)
          : "se devolvió a mano",
        mensaje: "La mercadería de esta nota ya volvió al stock.",
      });
    }
    if (nota.estado === "anulada") {
      return responder({ ok: false, error: "La nota de crédito está anulada: no se devuelve mercadería." });
    }

    // ---- 4) Odoo ----
    const auth = await odooCall("common", "login", [ODOO_DB, ODOO_LOGIN, ODOO_PASSWORD]);
    const uid = auth.result;
    if (!uid) return responder({ ok: false, error: "No se pudo autenticar en Odoo." });

    const ex: Ejecutar = (modelo, metodo, args, kwargs = {}) =>
      odooCall("object", "execute_kw", [ODOO_DB, uid, ODOO_PASSWORD, modelo, metodo, args, kwargs]);

    const datos = await leerPedido(ex, nota.pedido_odoo_id);
    if (datos.error) return responder({ ok: false, error: datos.error });

    const items: ItemNota[] = (nota.items ?? []).map((i: any) => ({
      linea_odoo_id: i.linea_odoo_id,
      codigo: i.codigo,
      producto: i.producto,
      cantidad: Number(i.cantidad),
    }));
    if (!items.length) return responder({ ok: false, error: "La nota de crédito no tiene artículos." });

    const plan = armarPlan(items, datos.movimientos);
    const problemas = plan.filter((l) => l.problema);
    const aDevolver = plan.filter((l) => l.reparto.length);

    // Lo que se le muestra al usuario, en los dos casos
    const resumen = {
      numero_pedido: nota.numero_pedido,
      estado_odoo: datos.orden.state,
      entregas: datos.salidasHechas.map((p: any) => ({ id: p.id, name: p.name })),
      // Devoluciones que el pedido ya tiene en Odoo: puede que esta mercadería ya volvió.
      // Si fue así, hay que usar «Ya se devolvió a mano» y NO mandar otra devolución.
      devoluciones_previas: datos.entradas,
      lineas: plan.map((l) => {
        // Lo que Odoo tiene de esta línea de venta, para que la pantalla pueda explicar
        // por qué una cantidad no se devuelve entera
        const movs = datos.movimientos.filter((m) => m.sale_line_id === l.linea_odoo_id);
        return {
          producto: l.producto,
          codigo: l.codigo,
          pedida: l.pedida,
          se_devuelve: l.reparto.length ? l.cubierta : 0,
          ya_devuelto: redondear(movs.reduce((a, m) => a + m.devuelto, 0)),
          disponible: redondear(movs.reduce((a, m) => a + m.disponible, 0)),
          entregas: [...new Set(l.reparto.map((r) => datos.nombres[r.picking_id] ?? r.picking_id))],
          problema: l.problema,
        };
      }),
    };

    if (accion === "revisar") {
      // Solo lectura: además del plan, la definición del asistente de devolución de
      // este Odoo, para poder ver qué campos pide cuando algo no entra.
      const campos = await camposDelAsistente(ex);
      return responder({
        ok: true,
        simulado: true,
        puede_devolver: aDevolver.length > 0,
        ...resumen,
        diagnostico: campos,
      });
    }

    // ---- 5) Devolver de verdad ----
    if (!DEVOLUCION_AUTOMATICA) {
      return responder({
        ok: false,
        desactivado: true,
        error:
          "La devolución automática está desactivada: el asistente de devolución de Odoo está personalizado y rechaza las líneas. Hacé la devolución a mano en Odoo y después marcá «Ya se devolvió a mano» en esta nota.",
        ...resumen,
      });
    }
    if (!aDevolver.length) {
      const detalle = problemas.map((p) => `${p.producto}: ${p.problema}`).join(" · ");
      await cliente.rpc("registrar_error_retorno_stock", {
        p_id: notaId,
        p_error: detalle || "No se encontró mercadería entregada para devolver.",
      });
      return responder({
        ok: false,
        error: "No hay nada que devolver: ningún artículo de la nota tiene mercadería entregada en Odoo.",
        ...resumen,
      });
    }

    // Toma la nota ANTES de escribir en Odoo. Si otro la está mandando, esto falla acá.
    const { error: errTomar } = await cliente.rpc("tomar_retorno_stock", { p_id: notaId });
    if (errTomar) return responder({ ok: false, error: errTomar.message });
    tomada = true;

    const grupos = agruparPorEntrega(aDevolver);
    const creados: { id: number; nombre: string }[] = [];
    let avisoValidacion: string | null = null;

    for (const [pickingOrigen, lineas] of grupos) {
      let nuevoId: number;
      try {
        nuevoId = await crearDevolucion(ex, pickingOrigen, lineas);
      } catch (e) {
        // Si ya se creó alguna devolución, se corta acá y se registra lo que existe:
        // volver a empezar crearía una segunda devolución del mismo pedido.
        if (!creados.length) throw e;
        avisoValidacion = (e as Error).message;
        break;
      }
      // Desde acá el remito EXISTE en Odoo. Si la validación falla, no se reintenta:
      // se guarda el remito igual y se avisa, para no crear una segunda devolución.
      let nombre = String(nuevoId);
      const rN = await ex("stock.picking", "read", [[nuevoId]], { fields: ["name", "display_name"] });
      const leido = rN.error ? null : rN.result?.[0];
      if (leido?.name) nombre = String(leido.name);
      else if (leido?.display_name) nombre = String(leido.display_name);
      creados.push({ id: nuevoId, nombre });

      try {
        await validarDevolucion(ex, nuevoId);
      } catch (e) {
        avisoValidacion = (e as Error).message;
        break;
      }
    }

    // ---- 6) Queda registrado, pase lo que pase con la validación ----
    // Último control antes de escribir: a la base va un entero y nada más.
    const principal = idDeOdoo(creados[0]?.id);
    if (!principal) {
      throw new Error(
        `La devolución se creó en Odoo pero su número de remito no es un entero (${JSON.stringify(creados[0])?.slice(0, 200)}). NO reintentes: revisá el pedido en Odoo y, si la devolución está hecha, usá «Ya se devolvió a mano».`,
      );
    }
    const { error: errReg } = await cliente.rpc("registrar_retorno_stock", {
      p_id: notaId,
      p_picking_id: principal,
      p_picking_nombre: creados.map((c) => c.nombre).join(", ").slice(0, 200),
    });
    tomada = false;

    if (errReg) {
      // Caso raro y el único peligroso: Odoo tiene la devolución y la app no la pudo anotar.
      // Queda escrito en la nota para que no se pierda al cerrar la pantalla.
      try {
        await cliente.rpc("registrar_error_retorno_stock", {
          p_id: notaId,
          p_error: `OJO: la devolución ${creados.map((c) => c.nombre).join(", ")} EXISTE en Odoo pero no se pudo anotar acá (${errReg.message}). No reintentes: verificá en Odoo y usá «Ya se devolvió a mano».`,
        });
      } catch {
        /* si tampoco se puede anotar el error, al menos se devuelve en la respuesta */
      }
      return responder({
        ok: false,
        error: `La devolución se creó en Odoo (${creados.map((c) => c.nombre).join(", ")}) pero no se pudo anotar en la nota: ${errReg.message}. NO vuelvas a apretar el botón: anotalo a mano y avisá al administrador.`,
        remitos: creados,
      });
    }

    if (avisoValidacion) {
      return responder({
        ok: true,
        parcial: true,
        remitos: creados,
        mensaje: `La devolución se creó en Odoo (${creados.map((c) => c.nombre).join(", ")}) pero no quedó validada: ${avisoValidacion}`,
        ...resumen,
      });
    }

    return responder({
      ok: true,
      remitos: creados,
      mensaje: `El stock volvió a Odoo. Remito ${creados.map((c) => c.nombre).join(", ")}.`,
      ...resumen,
    });
  } catch (error) {
    const msg = (error as Error).message || "Error inesperado.";
    // Si la nota quedó tomada, se libera y queda el motivo a la vista
    if (cliente && notaId && tomada) {
      try {
        await cliente.rpc("registrar_error_retorno_stock", { p_id: notaId, p_error: msg });
      } catch {
        /* si ni esto se puede anotar, al menos la nota queda sin remito y la reserva vence */
      }
    }
    return responder({ ok: false, error: msg });
  }
});
