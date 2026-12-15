import { useState, useEffect, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { traerPorTramos, inicioDeHoy } from '../lib/consultas'
import { ordenarPorPrioridad } from '../utils/helpers'

// Cuánto historial tiene la app cargado en memoria.
//
// Los pedidos ACTIVOS se traen SIEMPRE, sin importar de cuándo sean: nunca puede
// faltar uno de la cola de trabajo. Los ya cerrados (entregados y cancelados) se
// traen de los últimos DIAS_HISTORIAL días, que es lo que se sigue mirando en
// «Mis pedidos» (Retirados y Cancelados).
//
// Más atrás de esto: Métricas y Objetivos consultan el mes que les pidas, el
// Excel consulta el día, y el buscador tiene un botón para buscar en toda la
// tabla. Ninguno depende de esta lista.
//
// Cuánto cuesta cada día de ventana, con ~85 entregas diarias: 85 filas más,
// unos 6 KB más por carga (ya comprimido). Treinta días son ~2.700 filas, unos
// 200 KB. Se pagan UNA vez por sesión: los refrescos posteriores traen solo la
// cola y el día de hoy (ver refrescarCola), porque un pedido cerrado hace tres
// semanas no cambia y volver a bajarlo es tirar datos a la basura.
export const DIAS_HISTORIAL = 30

// Las consultas de pedidos salen todas de acá, con el mismo orden estable:
// los tramos de traerPorTramos lo necesitan para no repetir ni saltear filas.
const pedidosDe = (afinar) => () =>
  afinar(supabase.from('pedidos').select('*'))
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })

// Mezcla lotes de pedidos sobre lo que ya había, sin repetir
const juntar = (previos, lotes) => {
  const porId = new Map(previos.map((p) => [p.id, p]))
  for (const lote of lotes) for (const p of lote) porId.set(p.id, p)
  return ordenarPorPrioridad([...porId.values()])
}

// Cuántos ids se piden por consulta cuando se recontrolan los activos
const IDS_POR_CONSULTA = 150

export function useAppData({ onNuevoEnEspera } = {}) {
  const [pedidos, setPedidos] = useState([])
  const [clientes, setClientes] = useState([])
  const [usuarios, setUsuarios] = useState([])
  const [loading, setLoading] = useState(true)
  const callbackRef = useRef(onNuevoEnEspera)
  callbackRef.current = onNuevoEnEspera

  const cargadoRef = useRef(false)
  const ultimaCargaRef = useRef(0)

  // Copia de la lista para poder leerla dentro del refresco sin que éste
  // dependa de ella y se recree en cada cambio
  const pedidosRef = useRef([])
  pedidosRef.current = pedidos

  // ---------- Carga completa ----------
  // Una sola vez al abrir la app: la cola activa, el historial de la ventana,
  // los clientes y los usuarios.
  const cargaCompleta = useCallback(async () => {
    if (!cargadoRef.current) setLoading(true)

    const desde = new Date(Date.now() - DIAS_HISTORIAL * 24 * 60 * 60 * 1000).toISOString()
    // Tres consultas simples en lugar de una con condiciones combinadas: cada una
    // puede usar su índice y se entiende de un vistazo. Se superponen (un pedido
    // activo de hoy entra en las tres) y después se juntan sin repetir.
    const [activosRes, cargadosRes, entregadosRes, clientesRes, usuariosRes] = await Promise.all([
      traerPorTramos(pedidosDe((q) => q.eq('activo', true))),
      traerPorTramos(pedidosDe((q) => q.gte('created_at', desde))),
      traerPorTramos(pedidosDe((q) => q.gte('entregado_at', desde))),
      traerPorTramos(() =>
        supabase.from('clientes').select('*').eq('activo', true).order('nombre').order('id')),
      traerPorTramos(() =>
        supabase.from('usuarios').select('*').eq('activo', true).order('id')),
    ])

    // Si una consulta falla (por ejemplo, sin conexión) se conserva lo que ya había
    // en pantalla. Los pedidos se reemplazan solo si las TRES partes llegaron bien:
    // con una sola que falle, la lista quedaría incompleta y no se vería.
    if (!activosRes.error && !cargadosRes.error && !entregadosRes.error) {
      setPedidos(juntar([], [activosRes.data, cargadosRes.data, entregadosRes.data]))
    }
    if (!clientesRes.error) setClientes(clientesRes.data || [])
    if (!usuariosRes.error) setUsuarios(usuariosRes.data || [])
    cargadoRef.current = true
    ultimaCargaRef.current = Date.now()
    setLoading(false)
  }, [])

  // ---------- Refresco liviano ----------
  // Lo que puede haber cambiado desde hace un rato: la cola activa y el día de
  // hoy. Son unas 250 filas en lugar de 2.700, así que volver a la pestaña o
  // actualizar un pedido sale casi gratis. El historial viejo no se vuelve a
  // pedir porque no cambia; si cambiara, el aviso en tiempo real lo trae.
  const refrescarCola = useCallback(async () => {
    const hoy = inicioDeHoy()

    // Los que en memoria figuran activos se vuelven a leer por id. Es lo que
    // hace que el refresco sirva de red de seguridad: si otro cerró un pedido
    // de hace dos semanas y se perdió el aviso en tiempo real, acá se nota.
    // Sin esto quedaría en la cola como si siguiera activo.
    const idsActivos = pedidosRef.current.filter((p) => p.activo).map((p) => p.id)
    const tandasDeIds = []
    for (let i = 0; i < idsActivos.length; i += IDS_POR_CONSULTA) {
      tandasDeIds.push(idsActivos.slice(i, i + IDS_POR_CONSULTA))
    }

    const consultas = [
      traerPorTramos(pedidosDe((q) => q.eq('activo', true))),
      traerPorTramos(pedidosDe((q) => q.gte('created_at', hoy))),
      traerPorTramos(pedidosDe((q) => q.gte('entregado_at', hoy))),
      ...tandasDeIds.map((ids) => traerPorTramos(pedidosDe((q) => q.in('id', ids)))),
    ]
    const resultados = await Promise.all(consultas)
    // Con cualquier error se deja la pantalla como estaba: media lista es peor
    if (resultados.some((r) => r.error)) return

    // Se mezcla sobre lo que hay, no se reemplaza: lo viejo que ya está cargado
    // tiene que seguir en la lista.
    setPedidos((previos) => juntar(previos, resultados.map((r) => r.data)))
    ultimaCargaRef.current = Date.now()
  }, [])

  useEffect(() => { cargaCompleta() }, [cargaCompleta])

  // Al volver a la pestaña se actualizan los datos en silencio
  // (por si se perdió algún aviso en tiempo real mientras estaba en segundo plano)
  useEffect(() => {
    const alVolver = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - ultimaCargaRef.current < 20000) return
      refrescarCola()
    }
    document.addEventListener('visibilitychange', alVolver)
    return () => document.removeEventListener('visibilitychange', alVolver)
  }, [refrescarCola])

  useEffect(() => {
    const channel = supabase.channel('pedidos-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pedidos' }, (payload) => {
        if (payload.eventType === 'INSERT') {
          setPedidos(prev => {
            if (prev.find(p => p.id === payload.new.id)) return prev
            if (payload.new.estado === 'en_espera') callbackRef.current?.(payload.new)
            return ordenarPorPrioridad([...prev, payload.new])
          })
        } else if (payload.eventType === 'UPDATE') {
          setPedidos(prev => {
            // Un pedido que se actualiza y no estaba en la lista (por ejemplo, uno
            // viejo que recién ahora se entrega) se agrega en lugar de perderse.
            const estaba = prev.some(p => p.id === payload.new.id)
            const actualizado = estaba
              ? prev.map(p => p.id === payload.new.id ? { ...p, ...payload.new } : p)
              : [...prev, payload.new]
            if (payload.new.estado === 'en_espera' && payload.old?.estado !== 'en_espera') {
              callbackRef.current?.(payload.new)
            }
            return ordenarPorPrioridad(actualizado)
          })
        } else if (payload.eventType === 'DELETE') {
          setPedidos(prev => prev.filter(p => p.id !== payload.old.id))
        }
      })
      .subscribe()

    return () => supabase.removeChannel(channel)
  }, [])

  const clientesMap = Object.fromEntries(clientes.map(c => [c.id, c]))
  const usuariosMap = Object.fromEntries(usuarios.map(u => [u.id, u]))

  // refetch es el refresco liviano: lo llaman las pantallas después de cambiar
  // un pedido, y lo que cambió siempre es de hoy o está en la cola activa.
  return { pedidos, clientes, usuarios, clientesMap, usuariosMap, loading, refetch: refrescarCola, recargarTodo: cargaCompleta }
}
