-- Índices para la tabla pedidos
-- ================================================================
-- Correr una sola vez en el SQL editor de Supabase. Es seguro repetirlo:
-- "if not exists" hace que no falle si el índice ya está.
--
-- Con la tabla en ~1000 filas Postgres igual lee la tabla entera porque le sale
-- más barato, así que no vas a notar la diferencia HOY. Esto es para cuando la
-- tabla tenga decenas de miles: entonces cada una de estas consultas sigue
-- costando lo mismo en lugar de ponerse cada vez más lenta.
--
-- Están todos pensados para las consultas que la app hace de verdad; no hay
-- ninguno "por si acaso", porque cada índice que sobra hace más lento guardar
-- un pedido.

-- 1. La cola de trabajo: los pedidos activos, del más nuevo al más viejo.
--    La usan Expedición, Mis pedidos y los avisos.
--    Es un índice parcial: solo guarda las filas activas, así que se mantiene
--    chico para siempre aunque la tabla crezca.
create index if not exists pedidos_activos_idx
  on public.pedidos (created_at desc, id desc)
  where activo;

-- 2. Los pedidos por fecha de carga, para traer el historial reciente.
create index if not exists pedidos_created_at_idx
  on public.pedidos (created_at desc, id desc);

-- 3. Las entregas por fecha. Es el que más trabaja: lo usan el calendario de
--    Métricas, Objetivos, el Excel de entregas y Validar salidas.
create index if not exists pedidos_entregados_idx
  on public.pedidos (entregado_at, id)
  where estado = 'entregado';

-- 4. Los pedidos ya cerrados pero entregados hace poco, para el historial.
create index if not exists pedidos_entregado_at_idx
  on public.pedidos (entregado_at desc)
  where entregado_at is not null;

-- 5. Búsqueda y control de duplicados por número de pedido.
create index if not exists pedidos_numero_idx
  on public.pedidos (numero_pedido);

-- 6. El contador de "pedidos en espera" del menú.
create index if not exists pedidos_estado_activos_idx
  on public.pedidos (estado)
  where activo;

-- Para ver que quedaron:
-- select indexname from pg_indexes where tablename = 'pedidos' order by indexname;
