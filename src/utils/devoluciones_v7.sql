-- Devoluciones v7 — observaciones editables en las constancias
-- ============================================================================
-- Correr una sola vez en el SQL editor de Supabase. Es seguro repetirlo.
--
-- Qué resuelve: las observaciones de un cambio, de un pendiente de entrega o de
-- una devolución rechazada quedaban fijas al cargarlas. Si alguien se olvidaba
-- de escribirlas, o había que corregirlas, no había forma.
--
-- Queda registrado quién las editó y cuándo. Eso importa: la constancia se
-- imprime y la firma el cliente, así que si el texto cambia después tiene que
-- poder verse que cambió y de quién fue.

alter table public.constancias_devolucion
  add column if not exists observaciones_por        uuid references public.usuarios(id);
alter table public.constancias_devolucion
  add column if not exists observaciones_por_nombre text;
alter table public.constancias_devolucion
  add column if not exists observaciones_at         timestamptz;


-- ----------------------------------------------------------------------------
-- Guardar (o borrar) las observaciones de una constancia
--
-- Lo pueden hacer los mismos que las cargan: admin y encargado de expedición.
-- No se exige ser quien la creó, a propósito: el caso típico es justamente que
-- la cargó otro y quedó sin la observación. Si preferís que solo la pueda tocar
-- quien la creó, cambiar la condición del rol por una como la de
-- anular_constancia_devolucion.
--
-- Una constancia anulada no se toca: es un registro cerrado.
-- ----------------------------------------------------------------------------
create or replace function public.guardar_observaciones_constancia(p_id bigint, p_texto text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_estado  text;
  v_texto   text := nullif(trim(coalesce(p_texto, '')), '');
begin
  select * into v_usuario from public.usuarios where id = auth.uid();
  if v_usuario.id is null or not v_usuario.activo
     or v_usuario.rol not in ('admin', 'encargado_expedicion') then
    raise exception 'No tenés permiso para editar estas observaciones.';
  end if;

  if length(coalesce(v_texto, '')) > 1000 then
    raise exception 'Las observaciones no pueden pasar de 1000 caracteres.';
  end if;

  select estado into v_estado from public.constancias_devolucion where id = p_id;
  if v_estado is null then
    raise exception 'El registro no existe.';
  end if;
  if v_estado = 'anulada' then
    raise exception 'No se pueden editar las observaciones de un registro anulado.';
  end if;

  update public.constancias_devolucion
     set observaciones            = v_texto,
         observaciones_por        = case when v_texto is null then null else v_usuario.id end,
         observaciones_por_nombre = case when v_texto is null then null else v_usuario.nombre end,
         observaciones_at         = case when v_texto is null then null else now() end
   where id = p_id;
end;
$$;

revoke all on function public.guardar_observaciones_constancia(bigint, text) from public, anon;
grant execute on function public.guardar_observaciones_constancia(bigint, text) to authenticated;

-- Para probarla:
-- select public.guardar_observaciones_constancia(1, 'prueba');
