-- ============================================================================
-- Permisos de ejecución de las funciones. Aplicado el 29/11/2026.
-- Se puede volver a ejecutar sin problema.
-- ============================================================================
--
-- POR QUÉ
--
-- PostgreSQL le da permiso de ejecución a PUBLIC sobre toda función nueva, por
-- defecto. PUBLIC incluye al rol anon, que es el visitante sin sesión, y cuya
-- clave viaja dentro del JavaScript de la app.
--
-- Al revisar los permisos el 29/11/2026, siete funciones tenían ese permiso
-- por defecto todavía puesto. La más grave era anular_gestion_presupuesto:
-- es security definer, así que se saltea RLS por completo.
--
-- IMPORTANTE: volvé a ejecutar este archivo cada vez que borres y vuelvas a
-- crear alguna de estas funciones. Un "create or replace" conserva los
-- permisos, pero un "drop" seguido de "create" los vuelve a poner por defecto.
--
-- ----------------------------------------------------------------------------
-- CÓMO REVISAR CÓMO ESTÁN HOY
--
--   select p.proname as funcion,
--          pg_get_function_identity_arguments(p.oid) as argumentos,
--          p.prosecdef as security_definer,
--          coalesce(array_to_string(p.proacl, ' | '),
--                   'SIN ACL: la ejecuta cualquiera') as permisos
--     from pg_proc p
--     join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--    order by p.prosecdef desc, p.proname;
--
-- Cómo leer el resultado: la notación es grantee=privilegios/quien_lo_dio.
-- Cuando el grantee está vacío, como en "=X/postgres", ese grantee es PUBLIC.
-- Las filas con security_definer = true y PUBLIC son las peligrosas: se
-- saltean RLS y las puede llamar cualquiera.
-- ============================================================================


-- ----------------------------------------------------------------------------
-- La grave: security definer, se saltea RLS.
-- ----------------------------------------------------------------------------
revoke all on function public.anular_gestion_presupuesto(uuid, text)
  from public;

-- ----------------------------------------------------------------------------
-- Las de presupuestos: no son security definer, así que RLS las contiene
-- igual. Se las quitamos a PUBLIC por las dudas: no hay razón para que un
-- visitante sin sesión pueda llamarlas.
-- ----------------------------------------------------------------------------
revoke all on function public.cambiar_estado_presupuesto(uuid, text)
  from public;
revoke all on function public.cerrar_presupuesto(uuid, text, text, numeric, text, text)
  from public;
revoke all on function public.programar_seguimiento_presupuesto(uuid, timestamptz)
  from public;
revoke all on function public.reabrir_presupuesto(uuid, text)
  from public;
revoke all on function public.registrar_gestion_presupuesto(uuid, text, text, text, text, text, timestamptz)
  from public;

-- Ninguna de las seis pierde su permiso de authenticated, así que todos los
-- usuarios con sesión siguen pudiendo usarlas igual que antes.


-- ============================================================================
-- PENDIENTE: pasar_retira_manana_a_hoy()
-- ============================================================================
-- Esta función también es ejecutable por PUBLIC. No es security definer, así
-- que RLS la contiene, pero conviene quitársela igual.
--
-- No se revocó el 29/11/2026 a propósito: es la tarea que pasa los pedidos de
-- "retira mañana" a "viene hoy", y no sabemos con qué rol corre el programador.
-- Si corre como postgres, revocarla de PUBLIC no la afecta. Si corriera con
-- otro rol, la rompería.
--
-- Antes de descomentar la línea de abajo, confirmá cómo está programada:
--
--   select jobname, schedule, command, username
--     from cron.job;
--
-- Si username es 'postgres', descomentá y ejecutá:
--
-- revoke all on function public.pasar_retira_manana_a_hoy() from public;


-- ============================================================================
-- LO QUE ESTÁ BIEN Y NO HAY QUE TOCAR
-- ============================================================================
-- _borrar_pedidos(uuid[])   Solo postgres puede ejecutarla. Es la que borra de
--                           verdad; la llama borrar_cancelados_de. Correcto.
--
-- rol_actual()              Ejecutable por cualquiera, pero inofensiva:
--                           devuelve el rol de quien la llama y nada más. Para
--                           un visitante sin sesión devuelve nulo. Además las
--                           políticas RLS la necesitan, así que no se la
--                           quites a authenticated.
--
-- pges_solo_anulacion()     Funciones de trigger. Que estén sin ACL es normal:
-- pseg_proteger_originales()  las invoca el trigger, y llamarlas a mano falla
--                           porque no hay contexto de trigger.
