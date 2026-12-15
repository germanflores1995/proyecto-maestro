-- Devoluciones v8 — observaciones editables en las notas de crédito
-- ============================================================================
-- Correr una sola vez en el SQL editor de Supabase. Es seguro repetirlo.
--
-- Igual que devoluciones_v7.sql hizo con las constancias, pero para el campo
-- «observaciones» de la nota de crédito: el que se escribe al cargarla y hasta
-- ahora quedaba fijo.
--
-- Ojo con la diferencia entre los dos cuadros de la nota:
--   observaciones       → las de quien cargó la nota (esto).
--   observaciones_caja  → las propias de Caja (ya eran editables, por
--                         guardar_observaciones_caja, y las toca solo Caja).
-- Son dos cosas distintas a propósito y cada una tiene su permiso.

alter table public.notas_credito
  add column if not exists observaciones_por        uuid references public.usuarios(id);
alter table public.notas_credito
  add column if not exists observaciones_por_nombre text;
alter table public.notas_credito
  add column if not exists observaciones_at         timestamptz;


-- ----------------------------------------------------------------------------
-- Guardar (o borrar) las observaciones de una nota de crédito
--
-- Lo pueden hacer los mismos que la cargan: admin y encargado de expedición.
-- Caja no: Caja tiene su propio cuadro, que es el sentido de que haya dos.
--
-- Una nota anulada no se toca: es un registro cerrado. Una ya realizada sí,
-- porque el caso típico es tener que aclarar algo después.
-- ----------------------------------------------------------------------------
create or replace function public.guardar_observaciones_nota(p_id bigint, p_texto text)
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

  select estado into v_estado from public.notas_credito where id = p_id;
  if v_estado is null then
    raise exception 'La nota de crédito no existe.';
  end if;
  if v_estado = 'anulada' then
    raise exception 'No se pueden editar las observaciones de una nota anulada.';
  end if;

  update public.notas_credito
     set observaciones            = v_texto,
         observaciones_por        = case when v_texto is null then null else v_usuario.id end,
         observaciones_por_nombre = case when v_texto is null then null else v_usuario.nombre end,
         observaciones_at         = case when v_texto is null then null else now() end
   where id = p_id;
end;
$$;

revoke all on function public.guardar_observaciones_nota(bigint, text) from public, anon;
grant execute on function public.guardar_observaciones_nota(bigint, text) to authenticated;

-- Para probarla:
-- select public.guardar_observaciones_nota(1, 'prueba');
