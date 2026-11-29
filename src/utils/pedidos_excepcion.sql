-- ============================================================================
-- Carga excepcional de pedidos ya vendidos (solo administrador)
-- Agrega la marca «Excepción» y el motivo a los pedidos. Se puede correr más de una vez.
-- ============================================================================
alter table public.pedidos add column if not exists excepcion boolean not null default false;
alter table public.pedidos add column if not exists excepcion_motivo text;
