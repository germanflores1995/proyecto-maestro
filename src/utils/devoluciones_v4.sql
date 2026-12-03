-- ============================================================================
-- Devoluciones v4 (correr DESPUÉS de devoluciones_v3.sql). Se puede correr más de una vez.
--
--  1. Nueva sección «Pendientes de entrega»: mercadería de un pedido vendido que
--     el cliente todavía no se llevó. Funciona igual que Cambios: nace pendiente
--     y se confirma con un botón.
--  2. Observaciones de Caja en las notas de crédito: un campo propio, aparte del
--     que escribe quien carga la nota, editable en cualquier momento.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Pendientes de entrega
-- ----------------------------------------------------------------------------

-- Nuevo tipo de constancia
alter table public.constancias_devolucion drop constraint if exists constancias_devolucion_tipo_check;
alter table public.constancias_devolucion add constraint constancias_devolucion_tipo_check
  check (tipo in ('cambio', 'rechazada', 'pendiente_entrega'));

-- Nuevo sentido de artículo: una sola lista, lo que queda por entregar
alter table public.constancias_devolucion_items drop constraint if exists constancias_devolucion_items_sentido_check;
alter table public.constancias_devolucion_items add constraint constancias_devolucion_items_sentido_check
  check (sentido in ('vuelve', 'lleva', 'rechazado', 'entregar'));

-- Crear: los cambios y los pendientes de entrega nacen «pendiente»; las rechazadas, «registrada»
-- p_items: [{ sentido, linea_odoo_id, codigo, producto, cantidad }]
create or replace function public.crear_constancia_devolucion(
  p_tipo            text,
  p_cliente         text,
  p_items           jsonb,
  p_pedido_odoo_id  integer default null,
  p_numero_pedido   text default null,
  p_cliente_odoo_id integer default null,
  p_domicilio       text default null,
  p_localidad       text default null,
  p_observaciones   text default null
) returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_id      bigint;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('admin', 'encargado_expedicion') then
    raise exception 'No tenés permiso para cargar cambios, pendientes de entrega o devoluciones rechazadas.';
  end if;
  if p_tipo not in ('cambio', 'rechazada', 'pendiente_entrega') then
    raise exception 'Tipo inválido.';
  end if;
  if coalesce(trim(p_cliente), '') = '' then
    raise exception 'Falta el cliente.';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'No cargaste ningún artículo.';
  end if;
  if p_tipo in ('cambio', 'pendiente_entrega') and p_pedido_odoo_id is null then
    raise exception 'Hay que elegir el pedido.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) x
              where coalesce(trim(x->>'producto'), '') = ''
                 or coalesce((x->>'cantidad')::numeric, 0) <= 0
                 or (x->>'sentido') not in ('vuelve', 'lleva', 'rechazado', 'entregar')) then
    raise exception 'Revisá los artículos: falta la descripción o la cantidad.';
  end if;

  insert into public.constancias_devolucion
    (tipo, estado, pedido_odoo_id, numero_pedido, cliente, cliente_odoo_id, cliente_domicilio,
     cliente_localidad, observaciones, creado_por, creado_por_nombre)
  values
    (p_tipo,
     case when p_tipo in ('cambio', 'pendiente_entrega') then 'pendiente' else 'registrada' end,
     p_pedido_odoo_id, nullif(trim(p_numero_pedido), ''), trim(p_cliente), p_cliente_odoo_id,
     nullif(trim(p_domicilio), ''), nullif(trim(p_localidad), ''), nullif(trim(p_observaciones), ''),
     v_usuario.id, v_usuario.nombre)
  returning id into v_id;

  insert into public.constancias_devolucion_items
    (constancia_id, sentido, linea_odoo_id, codigo, producto, cantidad)
  select v_id, x->>'sentido', (x->>'linea_odoo_id')::integer, nullif(trim(x->>'codigo'), ''),
         trim(x->>'producto'), (x->>'cantidad')::numeric
    from jsonb_array_elements(p_items) x;

  return v_id;
end;
$$;


-- Marcar como realizado: ahora también los pendientes de entrega
create or replace function public.marcar_constancia_realizada(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('admin', 'encargado_expedicion') then
    raise exception 'No tenés permiso para confirmar.';
  end if;
  update public.constancias_devolucion
     set estado = 'realizada', realizada_por = v_usuario.id,
         realizada_por_nombre = v_usuario.nombre, realizada_at = now()
   where id = p_id and tipo in ('cambio', 'pendiente_entrega') and estado = 'pendiente';
  if not found then
    raise exception 'Ya no está pendiente.';
  end if;
end;
$$;


-- ----------------------------------------------------------------------------
-- 2. Observaciones de Caja en las notas de crédito
-- ----------------------------------------------------------------------------
-- Campo propio, para no pisar lo que escribió quien cargó la nota.

alter table public.notas_credito add column if not exists observaciones_caja text;
alter table public.notas_credito add column if not exists observaciones_caja_por uuid references public.usuarios(id);
alter table public.notas_credito add column if not exists observaciones_caja_por_nombre text;
alter table public.notas_credito add column if not exists observaciones_caja_at timestamptz;

-- Guardar (o borrar) las observaciones de Caja. Se puede editar en cualquier momento,
-- también después de marcar la nota como realizada.
create or replace function public.guardar_observaciones_caja(p_id bigint, p_texto text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_texto   text := nullif(trim(coalesce(p_texto, '')), '');
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('caja', 'admin') then
    raise exception 'Solo Caja puede escribir estas observaciones.';
  end if;
  if length(coalesce(v_texto, '')) > 1000 then
    raise exception 'Las observaciones no pueden pasar de 1000 caracteres.';
  end if;

  update public.notas_credito
     set observaciones_caja            = v_texto,
         observaciones_caja_por        = case when v_texto is null then null else v_usuario.id end,
         observaciones_caja_por_nombre = case when v_texto is null then null else v_usuario.nombre end,
         observaciones_caja_at         = case when v_texto is null then null else now() end
   where id = p_id;
  if not found then
    raise exception 'La nota de crédito no existe.';
  end if;
end;
$$;


-- ----------------------------------------------------------------------------
-- Permisos: que no las pueda ejecutar cualquiera
-- ----------------------------------------------------------------------------
revoke all on function public.crear_constancia_devolucion(text, text, jsonb, integer, text, integer, text, text, text) from public, anon;
grant execute on function public.crear_constancia_devolucion(text, text, jsonb, integer, text, integer, text, text, text) to authenticated;

revoke all on function public.marcar_constancia_realizada(bigint) from public, anon;
grant execute on function public.marcar_constancia_realizada(bigint) to authenticated;

revoke all on function public.guardar_observaciones_caja(bigint, text) from public, anon;
grant execute on function public.guardar_observaciones_caja(bigint, text) to authenticated;


-- ----------------------------------------------------------------------------
-- Para verificar que quedó bien
-- ----------------------------------------------------------------------------
-- select conname, pg_get_constraintdef(oid)
--   from pg_constraint
--  where conrelid in ('public.constancias_devolucion'::regclass,
--                     'public.constancias_devolucion_items'::regclass)
--    and contype = 'c';
--
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'notas_credito'
--    and column_name like 'observaciones_caja%';
