-- ============================================================================
-- Devoluciones v6 (correr DESPUÉS de devoluciones_v5.sql). Se puede correr más de una vez.
--
--  1. Una nota cuyo stock ya volvió al almacén NO se puede anular. La mercadería
--     ya está adentro; anular la nota dejaría la app diciendo una cosa y el
--     almacén otra.
--  2. «Ya se devolvió a mano»: para las notas cuyo retorno se hizo directamente
--     en Odoo. Queda registrado sin volver a escribir en Odoo, así la app deja
--     de ofrecer el botón y no se intenta una segunda devolución.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Retorno hecho a mano en Odoo
-- ----------------------------------------------------------------------------
alter table public.notas_credito add column if not exists retorno_manual boolean not null default false;
-- Qué se hizo y por qué (lo escribe quien marca el retorno a mano)
alter table public.notas_credito add column if not exists retorno_detalle text;

-- Una nota cuenta como devuelta si tiene remito de Odoo o si se marcó a mano
create or replace function public.retorno_hecho(p_id bigint)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(retorno_picking_id is not null or retorno_manual, false)
    from public.notas_credito where id = p_id;
$$;


-- Marca el retorno como hecho SIN tocar Odoo. Para cuando la devolución ya se
-- hizo a mano: reintentarla crearía una segunda devolución del mismo pedido.
create or replace function public.marcar_retorno_manual(p_id bigint, p_detalle text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_nota    public.notas_credito%rowtype;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('admin', 'encargado_expedicion') then
    raise exception 'No tenés permiso para marcar el retorno de mercadería.';
  end if;

  select * into v_nota from public.notas_credito where id = p_id for update;
  if v_nota.id is null then
    raise exception 'La nota de crédito no existe.';
  end if;
  if v_nota.retorno_picking_id is not null or v_nota.retorno_manual then
    raise exception 'El retorno de esta nota ya estaba registrado.';
  end if;

  update public.notas_credito
     set retorno_manual      = true,
         retorno_detalle     = nullif(trim(p_detalle), ''),
         retorno_por         = v_usuario.id,
         retorno_por_nombre  = v_usuario.nombre,
         retorno_at          = now(),
         retorno_error       = null,
         retorno_error_at    = null,
         retorno_en_curso_at = null
   where id = p_id;
end;
$$;


-- ----------------------------------------------------------------------------
-- 2. «Tomar» también se niega si el retorno se marcó a mano
-- ----------------------------------------------------------------------------
create or replace function public.tomar_retorno_stock(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_nota    public.notas_credito%rowtype;
  v_items   jsonb;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('admin', 'encargado_expedicion') then
    raise exception 'No tenés permiso para devolver mercadería al stock.';
  end if;

  select * into v_nota from public.notas_credito where id = p_id for update;
  if v_nota.id is null then
    raise exception 'La nota de crédito no existe.';
  end if;
  if v_nota.estado = 'anulada' then
    raise exception 'La nota de crédito está anulada: no se devuelve mercadería.';
  end if;
  if v_nota.retorno_picking_id is not null then
    raise exception 'El stock de esta nota ya volvió a Odoo (remito %).',
      coalesce(v_nota.retorno_picking_nombre, v_nota.retorno_picking_id::text);
  end if;
  if v_nota.retorno_manual then
    raise exception 'El retorno de esta nota ya está marcado como hecho a mano en Odoo.';
  end if;
  if v_nota.retorno_en_curso_at is not null
     and v_nota.retorno_en_curso_at > now() - interval '2 minutes' then
    raise exception 'El retorno de esta nota se está mandando a Odoo en este momento. Esperá un momento y volvé a mirar.';
  end if;

  update public.notas_credito set retorno_en_curso_at = now() where id = p_id;

  select jsonb_agg(jsonb_build_object(
           'linea_odoo_id', i.linea_odoo_id,
           'codigo',        i.codigo,
           'producto',      i.producto,
           'cantidad',      i.cantidad
         ) order by i.id)
    into v_items
    from public.notas_credito_items i
   where i.nota_id = p_id;

  if v_items is null then
    raise exception 'La nota de crédito no tiene artículos.';
  end if;

  return jsonb_build_object(
    'nota_id',        v_nota.id,
    'pedido_odoo_id', v_nota.pedido_odoo_id,
    'numero_pedido',  v_nota.numero_pedido,
    'cliente',        v_nota.cliente,
    'items',          v_items
  );
end;
$$;


-- ----------------------------------------------------------------------------
-- 3. No se anula una nota cuyo stock ya volvió
-- ----------------------------------------------------------------------------
create or replace function public.anular_nota_credito(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_nota    public.notas_credito%rowtype;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo then
    raise exception 'Sin permiso.';
  end if;

  select * into v_nota from public.notas_credito where id = p_id for update;
  if v_nota.id is null then
    raise exception 'La nota de crédito no existe.';
  end if;

  -- La mercadería ya está adentro del almacén: anular dejaría la app y el stock
  -- diciendo cosas distintas. Primero hay que deshacer la devolución en Odoo.
  if v_nota.retorno_picking_id is not null then
    raise exception 'No se puede anular: el stock de esta nota ya volvió a Odoo (remito %). Primero hay que deshacer esa devolución en Odoo.',
      coalesce(v_nota.retorno_picking_nombre, v_nota.retorno_picking_id::text);
  end if;
  if v_nota.retorno_manual then
    raise exception 'No se puede anular: el retorno de esta nota está marcado como hecho a mano en Odoo.';
  end if;

  update public.notas_credito
     set estado = 'anulada',
         anulada_por = v_usuario.id,
         anulada_por_nombre = v_usuario.nombre,
         anulada_at = now()
   where id = p_id
     and estado = 'pendiente'
     and (v_usuario.rol = 'admin'
          or (v_usuario.rol = 'encargado_expedicion' and creado_por = v_usuario.id));
  if not found then
    raise exception 'No se puede anular: ya no está pendiente o no la creaste vos.';
  end if;
end;
$$;


-- ----------------------------------------------------------------------------
-- Permisos
-- ----------------------------------------------------------------------------
revoke all on function public.retorno_hecho(bigint) from public, anon;
grant execute on function public.retorno_hecho(bigint) to authenticated;

revoke all on function public.marcar_retorno_manual(bigint, text) from public, anon;
grant execute on function public.marcar_retorno_manual(bigint, text) to authenticated;

revoke all on function public.tomar_retorno_stock(bigint) from public, anon;
grant execute on function public.tomar_retorno_stock(bigint) to authenticated;

revoke all on function public.anular_nota_credito(bigint) from public, anon;
grant execute on function public.anular_nota_credito(bigint) to authenticated;


-- ----------------------------------------------------------------------------
-- Para verificar
-- ----------------------------------------------------------------------------
-- select id, estado, retorno_picking_nombre, retorno_manual, retorno_at
--   from public.notas_credito order by id;
