-- Totales de entregas calculados en la base
-- ================================================================
-- Correr una sola vez en el SQL editor de Supabase. Se puede repetir sin
-- problema: "create or replace" reemplaza la versión anterior.
--
-- Por qué: la app sumaba los montos en el navegador, recorriendo la lista de
-- pedidos que tenía cargada. Para el total del mes eso obliga a bajarse los
-- ~1.900 pedidos del mes en cada carga, y si la lista venía recortada el total
-- salía mal sin avisar. Acá se suma en la base y vuelve UNA fila.
--
-- De paso arregla la zona horaria: el día y el mes se cortan en hora de
-- Buenos Aires, igual que el Excel. Antes se usaba el reloj de cada PC, así que
-- en una máquina mal configurada los totales no coincidían con el Excel.

create or replace function public.totales_entregas(p_vendedor_id uuid default null)
returns table (
  monto_dia_todos    numeric,
  cantidad_dia_todos integer,
  monto_dia_vendedor numeric,
  monto_mes_vendedor numeric,
  cantidad_mes_vendedor integer
)
language plpgsql
stable
as $$
declare
  v_zona   text := 'America/Argentina/Buenos_Aires';
  v_hoy    date;
  v_dia_desde timestamptz;
  v_dia_hasta timestamptz;
  v_mes_desde timestamptz;
  v_mes_hasta timestamptz;
begin
  v_hoy := (now() at time zone v_zona)::date;
  -- El día y el mes, convertidos a momentos exactos en hora de Buenos Aires
  v_dia_desde := v_hoy::timestamp at time zone v_zona;
  v_dia_hasta := (v_hoy + 1)::timestamp at time zone v_zona;
  v_mes_desde := date_trunc('month', v_hoy)::timestamp at time zone v_zona;
  v_mes_hasta := (date_trunc('month', v_hoy) + interval '1 month')::timestamp at time zone v_zona;

  return query
  select
    -- Todos los vendedores, solo el día (es el número que mira el administrador)
    coalesce(sum(p.monto) filter (
      where p.entregado_at >= v_dia_desde and p.entregado_at < v_dia_hasta), 0)::numeric,
    count(*) filter (
      where p.entregado_at >= v_dia_desde and p.entregado_at < v_dia_hasta)::integer,
    -- Un vendedor en particular: su día y su mes
    coalesce(sum(p.monto) filter (
      where p_vendedor_id is not null and p.vendedor_id = p_vendedor_id
        and p.entregado_at >= v_dia_desde and p.entregado_at < v_dia_hasta), 0)::numeric,
    coalesce(sum(p.monto) filter (
      where p_vendedor_id is not null and p.vendedor_id = p_vendedor_id
        and p.entregado_at >= v_mes_desde and p.entregado_at < v_mes_hasta), 0)::numeric,
    count(*) filter (
      where p_vendedor_id is not null and p.vendedor_id = p_vendedor_id
        and p.entregado_at >= v_mes_desde and p.entregado_at < v_mes_hasta)::integer
  from public.pedidos p
  where p.estado = 'entregado'
    and p.entregado_at >= v_mes_desde   -- el mes en curso alcanza para las dos ventanas
    and p.entregado_at <  v_mes_hasta;
end;
$$;

grant execute on function public.totales_entregas(uuid) to authenticated;

-- Para probarla (reemplazá el uuid por el de un vendedor, o dejá null):
-- select * from public.totales_entregas(null);
