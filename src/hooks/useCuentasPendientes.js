import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { cargarCuentasPendientes, indiceCuentas } from "../lib/cuentasPendientes";

// La lista de clientes con cuenta pendiente, viva. La usan Expedición, Ventas y Caja.
//
// Hay varias pantallas montadas a la vez que la necesitan (la cola, la tabla de
// pedidos, el detalle, el formulario), así que NO se abre una consulta y un canal
// por componente: se comparte uno solo para toda la app. Un canal de Supabase no
// se puede suscribir dos veces con el mismo nombre, y además serían N consultas
// iguales en cada carga de pantalla.

let datos = [];
let cargado = false;
let canal = null;
const oyentes = new Set();

const avisar = () => oyentes.forEach((f) => f(datos));

async function traer() {
  try {
    datos = await cargarCuentasPendientes();
  } catch {
    // Si la tabla todavía no existe o no se puede leer, la app sigue sin avisos
    datos = [];
  }
  cargado = true;
  avisar();
}

function sumarOyente(fn) {
  oyentes.add(fn);
  if (!cargado) traer();
  else fn(datos);
  if (!canal) {
    canal = supabase
      .channel("cuentas-pendientes")
      .on("postgres_changes", { event: "*", schema: "public", table: "cuentas_pendientes" }, traer)
      .subscribe();
  }
  return () => {
    oyentes.delete(fn);
    // El último que se va cierra el canal
    if (!oyentes.size && canal) {
      supabase.removeChannel(canal);
      canal = null;
    }
  };
}

export function useCuentasPendientes() {
  const [cuentas, setCuentas] = useState(datos);
  const [cargando, setCargando] = useState(!cargado);

  useEffect(() => {
    return sumarOyente((lista) => {
      setCuentas(lista);
      setCargando(false);
    });
  }, []);

  const indice = useMemo(() => indiceCuentas(cuentas), [cuentas]);
  return { cuentas, indice, cargando, recargar: traer };
}
