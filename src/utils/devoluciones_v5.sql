-- ============================================================================
-- Devoluciones v5 — Retorno de mercadería al stock de Odoo
-- (correr DESPUÉS de devoluciones_v4.sql). Se puede correr más de una vez.
--
-- Qué hace esto y qué NO hace:
--   SÍ  → deja registrado en la nota de crédito el remito de devolución que se
--         creó en Odoo, para que el retorno no se pueda mandar dos veces.
--   NO  → no crea la nota de crédito contable en Odoo. Eso lo sigue haciendo
--         Caja a mano y se marca con «Marcar como realizada».
--
-- Un retorno duplicado mete stock que no existe y no se nota hasta el inventario,
-- así que la regla es: si la nota ya tiene remito de devolución, no se vuelve a correr.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. Dónde se guarda el retorno
-- ----------------------------------------------------------------------------
alter table public.notas_credito add column if not exists retorno_picking_id integer;
alter table public.notas_credito add column if not exists retorno_picking_nombre text;
alter table public.notas_credito add column if not exists retorno_por uuid references public.usuarios(id);
alter table public.notas_credito add column if not exists retorno_por_nombre text;
alter table public.notas_credito add column if not exists retorno_at timestamptz;
-- Último motivo por el que no se pudo devolver (se muestra en pantalla y se limpia al lograrlo)
alter table public.notas_credito add column if not exists retorno_error text;
alter table public.notas_credito add column if not exists retorno_error_at timestamptz;
-- Reserva mientras se habla con Odoo, para que dos clics simultáneos no manden dos
-- devoluciones. Vence sola a los 2 minutos por si el proceso se cortó en el medio.
alter table public.notas_credito add column if not exists retorno_en_curso_at timestamptz;

-- Una nota, un remito de devolución. Si el mismo remito aparece en dos notas,
-- es que algo se mandó dos veces: que la base lo impida.
create unique index if not exists notas_credito_retorno_picking_idx
  on public.notas_credito (retorno_picking_id)
  where retorno_picking_id is not null;


-- ----------------------------------------------------------------------------
-- 2. Quién puede mandar el retorno
-- ----------------------------------------------------------------------------
-- Los mismos que cargan la nota: son los que reciben la mercadería en el depósito.
create or replace function public.puede_devolver_stock()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.usuarios u
     where u.id = auth.uid()
       and u.activo
       and u.rol in ('admin', 'encargado_expedicion')
  );
$$;


-- ----------------------------------------------------------------------------
-- 3. Reservar el retorno ANTES de escribir en Odoo
-- ----------------------------------------------------------------------------
-- El orden importa. Si primero se escribiera en Odoo y después acá, una caída en
-- el medio dejaría stock devuelto sin registro, y el próximo clic lo devolvería
-- otra vez. Así que primero se toma la nota y después se habla con Odoo.
--
-- «Tomar» deja una marca de reserva que vence a los 2 minutos. Si el proceso se corta
-- justo después de escribir en Odoo, la marca vence y el botón vuelve a estar: por eso
-- «revisar» avisa cuando el pedido ya tiene devoluciones hechas en Odoo.
--
-- Devuelve el pedido y los ítems a devolver. Falla si la nota ya tiene retorno,
-- si está anulada, o si quien llama no tiene permiso.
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

  -- for update: si dos personas aprietan a la vez, la segunda espera y después ve el remito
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
  -- Alguien más está mandando este mismo retorno en este momento
  if v_nota.retorno_en_curso_at is not null
     and v_nota.retorno_en_curso_at > now() - interval '2 minutes' then
    raise exception 'El retorno de esta nota se está mandando a Odoo en este momento. Esperá un momento y volvé a mirar.';
  end if;

  -- Se toma la nota. El «for update» de arriba hace que dos llamadas simultáneas se
  -- ordenen: la segunda espera, lee esta marca y se detiene.
  update public.notas_credito
     set retorno_en_curso_at = now()
   where id = p_id;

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
-- 4. Registrar cómo salió
-- ----------------------------------------------------------------------------
-- Éxito: queda el remito, quién y cuándo, y se limpia el error anterior.
create or replace function public.registrar_retorno_stock(
  p_id              bigint,
  p_picking_id      integer,
  p_picking_nombre  text default null
)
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
    raise exception 'No tenés permiso para devolver mercadería al stock.';
  end if;
  if p_picking_id is null or p_picking_id <= 0 then
    raise exception 'Falta el remito de devolución de Odoo.';
  end if;

  update public.notas_credito
     set retorno_picking_id     = p_picking_id,
         retorno_picking_nombre = nullif(trim(p_picking_nombre), ''),
         retorno_por            = v_usuario.id,
         retorno_por_nombre     = v_usuario.nombre,
         retorno_at             = now(),
         retorno_error          = null,
         retorno_error_at       = null,
         retorno_en_curso_at    = null
   where id = p_id
     and retorno_picking_id is null;

  if not found then
    raise exception 'La nota no existe o su stock ya había vuelto a Odoo.';
  end if;
end;
$$;

-- Falla: queda el motivo a la vista, para no tener que ir a buscarlo a los logs.
create or replace function public.registrar_error_retorno_stock(p_id bigint, p_error text)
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
    raise exception 'No tenés permiso para devolver mercadería al stock.';
  end if;

  update public.notas_credito
     set retorno_error       = left(nullif(trim(coalesce(p_error, '')), ''), 500),
         retorno_error_at    = now(),
         retorno_en_curso_at = null
   where id = p_id
     and retorno_picking_id is null;
end;
$$;


-- ----------------------------------------------------------------------------
-- Permisos
-- ----------------------------------------------------------------------------
revoke all on function public.puede_devolver_stock() from public, anon;
grant execute on function public.puede_devolver_stock() to authenticated;

revoke all on function public.tomar_retorno_stock(bigint) from public, anon;
grant execute on function public.tomar_retorno_stock(bigint) to authenticated;

revoke all on function public.registrar_retorno_stock(bigint, integer, text) from public, anon;
grant execute on function public.registrar_retorno_stock(bigint, integer, text) to authenticated;

revoke all on function public.registrar_error_retorno_stock(bigint, text) from public, anon;
grant execute on function public.registrar_error_retorno_stock(bigint, text) to authenticated;


-- ----------------------------------------------------------------------------
-- Para verificar que quedó bien
-- ----------------------------------------------------------------------------
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'notas_credito'
--    and column_name like 'retorno%';
--
-- select proname from pg_proc
--  where pronamespace = 'public'::regnamespace
--    and proname in ('puede_devolver_stock','tomar_retorno_stock',
--                    'registrar_retorno_stock','registrar_error_retorno_stock');
