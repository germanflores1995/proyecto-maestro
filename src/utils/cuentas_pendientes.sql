-- ============================================================================
-- Cuentas pendientes — clientes que no pueden retirar mercadería por deuda
-- Se puede correr más de una vez.
--
-- Dos listas, con efectos distintos:
--   retiro_bloqueado  → NO se puede marcar el pedido como entregado
--   debe_abonar       → avisa, pero deja entregar (el cliente paga en caja)
--
-- La lista es temporal: el cliente entra y sale según su cuenta. La manejan
-- Caja y el administrador; Expedición y Ventas solo la ven.
--
-- Cómo se vincula un pedido con esta lista: por el id del cliente en Odoo
-- cuando el pedido lo tiene, y si no, por el nombre normalizado. Los pedidos
-- cargados antes de hoy no tienen el id, por eso hacen falta las dos vías.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. El id de cliente de Odoo en el pedido
-- ----------------------------------------------------------------------------
alter table public.pedidos add column if not exists cliente_odoo_id integer;
create index if not exists pedidos_cliente_odoo_idx on public.pedidos (cliente_odoo_id)
  where cliente_odoo_id is not null;


-- ----------------------------------------------------------------------------
-- 2. Normalizar el nombre, para los pedidos que no tienen id
-- ----------------------------------------------------------------------------
-- "FORTIS SRL - [FORTIS SRL]" y "  fortis srl " son el mismo cliente.
-- Misma regla que usa la app en pantalla (limpiarCliente), para que no se
-- desalineen: se corta en " - [" y se compara en minúsculas, sin espacios dobles.
create or replace function public.normalizar_cliente(p_nombre text)
returns text
language sql
immutable
as $$
  select nullif(
    regexp_replace(
      lower(trim(split_part(coalesce(p_nombre, ''), ' - [', 1))),
      '\s+', ' ', 'g'
    ), '');
$$;


-- ----------------------------------------------------------------------------
-- 3. La lista
-- ----------------------------------------------------------------------------
create table if not exists public.cuentas_pendientes (
  id                bigserial primary key,
  cliente_odoo_id   integer not null unique,
  cliente_nombre    text not null,
  cliente_nombre_norm text generated always as (public.normalizar_cliente(cliente_nombre)) stored,
  domicilio         text,
  localidad         text,
  provincia         text,
  estado            text not null check (estado in ('retiro_bloqueado', 'debe_abonar')),
  observaciones     text,
  creado_por        uuid references public.usuarios(id),
  creado_por_nombre text,
  created_at        timestamptz not null default now(),
  actualizado_por_nombre text,
  updated_at        timestamptz
);

create index if not exists cuentas_pendientes_norm_idx on public.cuentas_pendientes (cliente_nombre_norm);

-- Quién lo puso, quién lo movió y quién lo sacó. La lista es temporal, así que
-- sin esto no queda rastro de por qué un cliente pudo retirar un día dado.
create table if not exists public.cuentas_pendientes_historial (
  id              bigserial primary key,
  cliente_odoo_id integer not null,
  cliente_nombre  text,
  accion          text not null check (accion in ('alta', 'cambio', 'baja')),
  estado_anterior text,
  estado_nuevo    text,
  motivo          text,
  usuario_id      uuid references public.usuarios(id),
  usuario_nombre  text,
  created_at      timestamptz not null default now()
);

create index if not exists cuentas_pendientes_hist_idx
  on public.cuentas_pendientes_historial (cliente_odoo_id, created_at desc);


-- ----------------------------------------------------------------------------
-- 4. Permisos: la ve todo el mundo, la toca Caja y el administrador
-- ----------------------------------------------------------------------------
-- Expedición necesita verla para saber a quién no entregarle, y Ventas para el
-- aviso al cargar. Por eso la lectura es para cualquier usuario con sesión.
alter table public.cuentas_pendientes enable row level security;
alter table public.cuentas_pendientes_historial enable row level security;

revoke all on public.cuentas_pendientes            from anon;
revoke all on public.cuentas_pendientes_historial  from anon;
grant select on public.cuentas_pendientes           to authenticated;
grant select on public.cuentas_pendientes_historial to authenticated;
grant usage, select on sequence public.cuentas_pendientes_id_seq           to authenticated;
grant usage, select on sequence public.cuentas_pendientes_historial_id_seq to authenticated;

drop policy if exists "cuentas_select" on public.cuentas_pendientes;
create policy "cuentas_select" on public.cuentas_pendientes
  for select to authenticated using (true);

drop policy if exists "cuentas_hist_select" on public.cuentas_pendientes_historial;
create policy "cuentas_hist_select" on public.cuentas_pendientes_historial
  for select to authenticated using (true);

-- Escribir, solo por las funciones de abajo (no hay policy de insert/update/delete)


-- ----------------------------------------------------------------------------
-- 5. Quién la maneja
-- ----------------------------------------------------------------------------
create or replace function public.puede_gestionar_cuentas()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.usuarios u
     where u.id = auth.uid() and u.activo and u.rol in ('caja', 'admin')
  );
$$;


-- ----------------------------------------------------------------------------
-- 6. Alta y cambio de lista
-- ----------------------------------------------------------------------------
create or replace function public.guardar_cuenta_pendiente(
  p_cliente_odoo_id integer,
  p_cliente_nombre  text,
  p_estado          text,
  p_domicilio       text default null,
  p_localidad       text default null,
  p_provincia       text default null,
  p_observaciones   text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_antes   text;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo or v_usuario.rol not in ('caja', 'admin') then
    raise exception 'Solo Caja y el administrador manejan las cuentas pendientes.';
  end if;
  if p_estado not in ('retiro_bloqueado', 'debe_abonar') then
    raise exception 'Lista inválida.';
  end if;
  if p_cliente_odoo_id is null or p_cliente_odoo_id <= 0 then
    raise exception 'Falta el cliente de Odoo.';
  end if;
  if coalesce(trim(p_cliente_nombre), '') = '' then
    raise exception 'Falta el nombre del cliente.';
  end if;

  select estado into v_antes from public.cuentas_pendientes where cliente_odoo_id = p_cliente_odoo_id;

  insert into public.cuentas_pendientes as c
         (cliente_odoo_id, cliente_nombre, domicilio, localidad, provincia, estado,
          observaciones, creado_por, creado_por_nombre)
  values (p_cliente_odoo_id, trim(p_cliente_nombre), p_domicilio, p_localidad, p_provincia, p_estado,
          nullif(trim(p_observaciones), ''), v_usuario.id, v_usuario.nombre)
  on conflict (cliente_odoo_id) do update
     set cliente_nombre         = excluded.cliente_nombre,
         domicilio              = coalesce(excluded.domicilio, c.domicilio),
         localidad              = coalesce(excluded.localidad, c.localidad),
         provincia              = coalesce(excluded.provincia, c.provincia),
         estado                 = excluded.estado,
         observaciones          = coalesce(excluded.observaciones, c.observaciones),
         actualizado_por_nombre = v_usuario.nombre,
         updated_at             = now();

  insert into public.cuentas_pendientes_historial
         (cliente_odoo_id, cliente_nombre, accion, estado_anterior, estado_nuevo,
          motivo, usuario_id, usuario_nombre)
  values (p_cliente_odoo_id, trim(p_cliente_nombre),
          case when v_antes is null then 'alta' else 'cambio' end,
          v_antes, p_estado, nullif(trim(p_observaciones), ''), v_usuario.id, v_usuario.nombre);
end;
$$;


-- ----------------------------------------------------------------------------
-- 7. Baja: el cliente regularizó
-- ----------------------------------------------------------------------------
create or replace function public.sacar_cuenta_pendiente(
  p_cliente_odoo_id integer,
  p_motivo          text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_fila    public.cuentas_pendientes%rowtype;
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo or v_usuario.rol not in ('caja', 'admin') then
    raise exception 'Solo Caja y el administrador manejan las cuentas pendientes.';
  end if;

  select * into v_fila from public.cuentas_pendientes where cliente_odoo_id = p_cliente_odoo_id;
  if v_fila.id is null then
    raise exception 'Ese cliente no está en la lista.';
  end if;

  delete from public.cuentas_pendientes where cliente_odoo_id = p_cliente_odoo_id;

  insert into public.cuentas_pendientes_historial
         (cliente_odoo_id, cliente_nombre, accion, estado_anterior, estado_nuevo,
          motivo, usuario_id, usuario_nombre)
  values (p_cliente_odoo_id, v_fila.cliente_nombre, 'baja', v_fila.estado, null,
          nullif(trim(p_motivo), ''), v_usuario.id, v_usuario.nombre);
end;
$$;


-- ----------------------------------------------------------------------------
-- 8. El bloqueo de verdad: en la base, no solo en la pantalla
-- ----------------------------------------------------------------------------
-- Esconder el botón no alcanza. Un pedido de un cliente con el retiro bloqueado
-- no pasa a «entregado» ni aunque alguien llame a la base directamente.
create or replace function public.cuenta_bloquea_entrega(
  p_cliente_odoo_id integer,
  p_cliente_nombre  text
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.cliente_nombre
    from public.cuentas_pendientes c
   where c.estado = 'retiro_bloqueado'
     and (
       (p_cliente_odoo_id is not null and c.cliente_odoo_id = p_cliente_odoo_id)
       or (p_cliente_odoo_id is null
           and c.cliente_nombre_norm = public.normalizar_cliente(p_cliente_nombre))
     )
   limit 1;
$$;

create or replace function public.trg_bloquear_entrega()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cliente text;
begin
  if new.estado = 'entregado' and coalesce(old.estado, '') <> 'entregado' then
    v_cliente := public.cuenta_bloquea_entrega(new.cliente_odoo_id, new.cliente_nombre);
    if v_cliente is not null then
      raise exception
        'No se puede entregar: % tiene el retiro bloqueado por cuenta pendiente. Caja tiene que sacarlo de la lista primero.',
        v_cliente;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists bloquear_entrega on public.pedidos;
create trigger bloquear_entrega
  before update on public.pedidos
  for each row execute function public.trg_bloquear_entrega();


-- ----------------------------------------------------------------------------
-- Permisos de las funciones
-- ----------------------------------------------------------------------------
revoke all on function public.normalizar_cliente(text) from public, anon;
grant execute on function public.normalizar_cliente(text) to authenticated;

revoke all on function public.puede_gestionar_cuentas() from public, anon;
grant execute on function public.puede_gestionar_cuentas() to authenticated;

revoke all on function public.guardar_cuenta_pendiente(integer, text, text, text, text, text, text) from public, anon;
grant execute on function public.guardar_cuenta_pendiente(integer, text, text, text, text, text, text) to authenticated;

revoke all on function public.sacar_cuenta_pendiente(integer, text) from public, anon;
grant execute on function public.sacar_cuenta_pendiente(integer, text) to authenticated;

revoke all on function public.cuenta_bloquea_entrega(integer, text) from public, anon;
grant execute on function public.cuenta_bloquea_entrega(integer, text) to authenticated;


-- ----------------------------------------------------------------------------
-- Para verificar
-- ----------------------------------------------------------------------------
-- select cliente_odoo_id, cliente_nombre, estado, created_at from public.cuentas_pendientes order by cliente_nombre;
-- select * from public.cuentas_pendientes_historial order by created_at desc limit 20;
--
-- Probar el bloqueo (tiene que fallar si el cliente está en «retiro_bloqueado»):
-- update public.pedidos set estado = 'entregado' where id = '<un pedido de ese cliente>';
