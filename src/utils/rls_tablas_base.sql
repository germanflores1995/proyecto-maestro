-- ============================================================================
-- RLS y permisos de las tablas base: usuarios, pedidos, historial_pedidos
-- Aplicado el 29/11/2026. Se puede volver a ejecutar sin problema.
-- ============================================================================
--
-- POR QUÉ EXISTE ESTE ARCHIVO
--
-- schema.sql, en sus líneas 104-120, desactiva RLS y le da todos los permisos
-- al rol anon sobre estas tres tablas. El rol anon es el del visitante sin
-- iniciar sesión, y su clave viaja dentro del JavaScript de la app, así que
-- cualquiera que abra la página puede leerla.
--
-- La combinación de esas dos cosas significaba que, hasta el 29/11/2026,
-- cualquier persona en internet podía leer la tabla de usuarios con sus roles,
-- cambiarse el rol a admin, borrar pedidos y vaciar el historial.
--
-- NUNCA vuelvas a ejecutar schema.sql sobre producción: desharía todo esto.
--
-- ----------------------------------------------------------------------------
-- CÓMO ESTÁN PENSADAS LAS POLÍTICAS
--
-- Postgres tiene dos cerraduras independientes sobre cada tabla:
--   1. El permiso (GRANT): si un rol puede tocar la tabla, y para qué.
--   2. La política (RLS): de las filas que hay, cuáles puede tocar.
-- La segunda solo entra en juego si la primera dejó pasar.
--
-- Dos cosas NO pasan por RLS, y por eso nada de esto rompe la app:
--   - La clave de servicio (service_role), que usan las Edge Functions.
--   - Las funciones security definer, que corren con los permisos de su dueño
--     (marcar_listo_para_entregar, borrar_cancelados_de, crear_nota_credito...).
-- Lo que sí queda sujeto a las políticas es lo que sale del navegador.
--
-- Las políticas de abajo salieron de revisar las 30 consultas que la app hace
-- sobre estas tres tablas, no de un criterio genérico.
-- ============================================================================


-- ============================================================================
-- 1. QUITARLE LOS PERMISOS AL VISITANTE SIN SESIÓN
-- ============================================================================
-- Esto es lo que cerró la puerta a internet. Sin GRANT, el rol anon no puede
-- tocar estas tablas, tengan o no política.

revoke all on public.usuarios          from anon;
revoke all on public.pedidos           from anon;
revoke all on public.historial_pedidos from anon;

-- TRUNCATE vacía una tabla entera de un golpe. Ninguna app web lo usa.
revoke truncate on public.usuarios, public.pedidos, public.historial_pedidos
  from authenticated;


-- ============================================================================
-- 2. USUARIOS
-- ============================================================================
-- La app NUNCA escribe en esta tabla desde el navegador: solo tres lecturas
-- (useAppData, GestionUsuarios y el perfil propio en AuthContext).
-- Las altas, bajas y cambios de rol pasan por la Edge Function
-- gestionar-usuarios, que usa SUPABASE_SERVICE_ROLE_KEY y no pasa por RLS.
--
-- Por eso acá solo hay política de lectura. Sin política de insert, update ni
-- delete, esas tres operaciones quedan prohibidas desde el navegador.
-- Eso es lo que cierra la escalada de privilegios: ya no hay forma de que
-- alguien se cambie el rol a admin desde la consola.

drop policy if exists "usuarios_select" on public.usuarios;
create policy "usuarios_select"
  on public.usuarios
  for select
  to authenticated
  using (true);

alter table public.usuarios enable row level security;


-- ============================================================================
-- 3. PEDIDOS
-- ============================================================================
-- Políticas permisivas a propósito: cualquier usuario activo puede leer, crear
-- y modificar pedidos, igual que antes. Lo que cambia es que se bloquea el
-- borrado directo y se exige que el usuario tenga perfil y esté activo.
--
-- rol_actual() devuelve el rol solo si el usuario existe y está activo, así que
-- "is not null" equivale a "sos un usuario activo con perfil". De paso cierra
-- el caso del empleado dado de baja cuya sesión sigue viva.
--
-- PENDIENTE (segunda vuelta): estas políticas todavía no distinguen por rol.
-- Según las reglas 4 y 5 del proyecto, un vendedor no debería poder marcar
-- "listo_para_entregar" ni "entregado", ni retroceder desde "listo". Hoy la
-- app lo impide en pantalla, pero la pantalla se saltea. Se agrega cuando esta
-- primera vuelta esté probada y estable.

drop policy if exists "pedidos_select" on public.pedidos;
create policy "pedidos_select"
  on public.pedidos
  for select
  to authenticated
  using (true);

drop policy if exists "pedidos_insert" on public.pedidos;
create policy "pedidos_insert"
  on public.pedidos
  for insert
  to authenticated
  with check (public.rol_actual() is not null);

drop policy if exists "pedidos_update" on public.pedidos;
create policy "pedidos_update"
  on public.pedidos
  for update
  to authenticated
  using (public.rol_actual() is not null)
  with check (public.rol_actual() is not null);

-- Sin política de delete: borrar pedidos sigue pasando por borrar_cancelados_de,
-- que es security definer y no se ve afectada por RLS.

alter table public.pedidos enable row level security;


-- ============================================================================
-- 4. HISTORIAL_PEDIDOS
-- ============================================================================
-- Las 11 inserciones que hace la app pasan usuario_id = perfil.id, y ese
-- perfil.id es el mismo auth.uid(). No hay un solo update ni delete desde el
-- navegador. Eso permite dos cosas:
--
--   - Exigir usuario_id = auth.uid(): nadie puede anotar un movimiento a
--     nombre de otro.
--   - No dar política de update ni delete: el historial pasa a ser solo de
--     agregar. Es la evidencia de quién hizo qué, así que tiene que ser
--     inmutable.

drop policy if exists "historial_select" on public.historial_pedidos;
create policy "historial_select"
  on public.historial_pedidos
  for select
  to authenticated
  using (true);

drop policy if exists "historial_insert" on public.historial_pedidos;
create policy "historial_insert"
  on public.historial_pedidos
  for insert
  to authenticated
  with check (usuario_id = auth.uid());

alter table public.historial_pedidos enable row level security;


-- ============================================================================
-- VERIFICACIÓN
-- ============================================================================
-- Las tres tablas con RLS activo (tiene que dar 25 y 0 al 29/11/2026):
--
--   select count(*) filter (where rowsecurity)     as con_rls,
--          count(*) filter (where not rowsecurity) as sin_rls
--     from pg_tables where schemaname = 'public';
--
-- Las políticas que quedaron:
--
--   select tablename, policyname, cmd, roles
--     from pg_policies
--    where schemaname = 'public'
--      and tablename in ('usuarios', 'pedidos', 'historial_pedidos')
--    order by tablename, policyname;
--
-- Que anon no tenga nada sobre estas tablas (tiene que dar cero filas):
--
--   select table_name, grantee, privilege_type
--     from information_schema.role_table_grants
--    where table_schema = 'public'
--      and table_name in ('usuarios', 'pedidos', 'historial_pedidos')
--      and grantee = 'anon';


-- ============================================================================
-- CÓMO REVERTIR, SI HICIERA FALTA
-- ============================================================================
-- Desactivar RLS de una tabla deja las políticas creadas pero sin efecto, y
-- devuelve el comportamiento anterior al instante, sin borrar nada:
--
--   alter table public.usuarios          disable row level security;
--   alter table public.pedidos           disable row level security;
--   alter table public.historial_pedidos disable row level security;
--
-- Volver a activarlas es la misma línea con "enable".


-- ============================================================================
-- PUNTO A VIGILAR
-- ============================================================================
-- La función pasar_retira_manana_a_hoy() inserta en historial_pedidos con
-- usuario_id nulo, y no es security definer. Si corre como tarea programada
-- desde Postgres no pasa por RLS y sigue funcionando. Si alguna vez se la
-- llamara con sesión de usuario, la política historial_insert la rechazaría.
-- Verificar que los pedidos en "retira mañana" sigan pasando solos a
-- "viene hoy".
