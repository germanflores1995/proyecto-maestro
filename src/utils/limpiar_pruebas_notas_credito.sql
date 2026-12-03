-- ============================================================================
-- LIMPIEZA DE NOTAS DE CRÉDITO DE PRUEBA — correr UNA sola vez, a mano.
--
-- Esto BORRA registros y no se puede deshacer. No hay papelera.
-- Los artículos de cada nota se borran solos (la tabla de ítems tiene
-- "on delete cascade"), así que no hay que borrarlos aparte.
--
-- Hacelo en tres pasos, en este orden. No pegues todo junto.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- PASO 1 — Mirar qué hay. No borra nada.
-- ----------------------------------------------------------------------------
select n.id,
       n.numero_pedido,
       n.cliente,
       n.total,
       n.estado,
       n.created_at,
       n.creado_por_nombre,
       n.realizada_at,
       n.retorno_picking_nombre,
       count(i.id) as articulos
  from public.notas_credito n
  left join public.notas_credito_items i on i.nota_id = n.id
 group by n.id
 order by n.id;


-- ----------------------------------------------------------------------------
-- PASO 2 — Elegir. Poné acá los id que viste arriba y confirmá que son esos.
-- ----------------------------------------------------------------------------
-- Reemplazá la lista por los id reales. Volvé a mirar el resultado antes de borrar.
select id, numero_pedido, cliente, total, estado, created_at
  from public.notas_credito
 where id in (1, 2, 3)          -- <<<<<< PONÉ ACÁ LOS ID A BORRAR
 order by id;


-- ----------------------------------------------------------------------------
-- PASO 3 — Borrar. Solo cuando el paso 2 te mostró exactamente lo que querés.
-- ----------------------------------------------------------------------------
-- La misma lista de id, otra vez. Si no coincide con el paso 2, no la corras.
delete from public.notas_credito
 where id in (1, 2, 3);          -- <<<<<< LA MISMA LISTA DEL PASO 2


-- ----------------------------------------------------------------------------
-- Comprobar cómo quedó
-- ----------------------------------------------------------------------------
-- select estado, count(*) from public.notas_credito group by estado order by estado;
--
-- Y que no quedaron artículos sueltos (tiene que dar 0):
-- select count(*) from public.notas_credito_items i
--  where not exists (select 1 from public.notas_credito n where n.id = i.nota_id);
