-- ============================================================================
-- Devoluciones v3 (correr DESPUÉS de devoluciones_v2.sql). Se puede correr más de una vez.
--  · Cambios: ahora tienen estado Pendiente → Realizado (se confirma con un botón).
--  · Los cambios ya cargados quedan como Pendientes, para confirmarlos.
-- ============================================================================

alter table public.constancias_devolucion drop constraint if exists constancias_devolucion_estado_check;
alter table public.constancias_devolucion add constraint constancias_devolucion_estado_check
  check (estado in ('registrada', 'pendiente', 'realizada', 'anulada'));

alter table public.constancias_devolucion add column if not exists realizada_por uuid references public.usuarios(id);
alter table public.constancias_devolucion add column if not exists realizada_por_nombre text;
alter table public.constancias_devolucion add column if not exists realizada_at timestamptz;

update public.constancias_devolucion set estado = 'pendiente' where tipo = 'cambio' and estado = 'registrada';

-- Crear: los cambios nacen «pendiente»; las rechazadas, «registrada»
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
    raise exception 'No tenés permiso para cargar cambios o devoluciones rechazadas.';
  end if;
  if p_tipo not in ('cambio', 'rechazada') then
    raise exception 'Tipo inválido.';
  end if;
  if coalesce(trim(p_cliente), '') = '' then
    raise exception 'Falta el cliente.';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'No cargaste ningún artículo.';
  end if;
  if p_tipo = 'cambio' and p_pedido_odoo_id is null then
    raise exception 'El cambio tiene que tener un pedido.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_items) x
              where coalesce(trim(x->>'producto'), '') = ''
                 or coalesce((x->>'cantidad')::numeric, 0) <= 0
                 or (x->>'sentido') not in ('vuelve', 'lleva', 'rechazado')) then
    raise exception 'Revisá los artículos: falta la descripción o la cantidad.';
  end if;

  insert into public.constancias_devolucion
    (tipo, estado, pedido_odoo_id, numero_pedido, cliente, cliente_odoo_id, cliente_domicilio,
     cliente_localidad, observaciones, creado_por, creado_por_nombre)
  values
    (p_tipo, case when p_tipo = 'cambio' then 'pendiente' else 'registrada' end, p_pedido_odoo_id, nullif(trim(p_numero_pedido), ''), trim(p_cliente), p_cliente_odoo_id,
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


-- Marcar un cambio como realizado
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
    raise exception 'No tenés permiso para confirmar cambios.';
  end if;
  update public.constancias_devolucion
     set estado = 'realizada', realizada_por = v_usuario.id,
         realizada_por_nombre = v_usuario.nombre, realizada_at = now()
   where id = p_id and tipo = 'cambio' and estado = 'pendiente';
  if not found then
    raise exception 'El cambio ya no está pendiente.';
  end if;
end;
$$;

-- Anular: ahora también los pendientes
create or replace function public.anular_constancia_devolucion(p_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo then
    raise exception 'Sin permiso.';
  end if;
  update public.constancias_devolucion
     set estado = 'anulada', anulada_por = v_usuario.id,
         anulada_por_nombre = v_usuario.nombre, anulada_at = now()
   where id = p_id and estado in ('registrada', 'pendiente')
     and (v_usuario.rol = 'admin'
          or (v_usuario.rol = 'encargado_expedicion' and creado_por = v_usuario.id));
  if not found then
    raise exception 'No se puede anular: ya está realizado/anulado o no lo cargaste vos.';
  end if;
end;
$$;

revoke all on function public.marcar_constancia_realizada(bigint) from public, anon;
grant execute on function public.marcar_constancia_realizada(bigint) to authenticated;
