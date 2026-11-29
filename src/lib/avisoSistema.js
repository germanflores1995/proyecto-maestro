// Avisos del sistema (el cartel de Windows / Android, como los de WhatsApp) cuando la app
// está abierta pero en segundo plano: en otra pestaña, minimizada o detrás de otro programa.
//
// Usa un service worker chiquito (public/sw-avisos.js) porque en celulares y tablets
// el navegador solo permite mostrar avisos a través de uno. Se registra con un alcance propio
// ("/avisos/"), así no se mete con nada más de la app.

const SW_URL = "/sw-avisos.js";
const SW_ALCANCE = "/avisos/";

const soporta = () => typeof window !== "undefined" && "Notification" in window;

let registro = null;
let preparado = false;

// Se llama una vez al iniciar sesión
export function prepararAvisosSistema() {
  if (preparado || !soporta()) return;
  preparado = true;

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker
      .register(SW_URL, { scope: SW_ALCANCE })
      .then((r) => {
        registro = r;
      })
      .catch((e) => console.warn("No se pudo preparar el aviso del sistema:", e?.message));

    // Al tocar un aviso, el service worker le dice a la app a qué sección ir
    navigator.serviceWorker.addEventListener("message", (e) => {
      if (e.data?.tipo === "abrir-pagina") {
        window.dispatchEvent(new CustomEvent("maestro-abrir-pagina", { detail: e.data.pagina }));
      }
    });
    try {
      navigator.serviceWorker.startMessages();
    } catch {
      /* navegador viejo */
    }
  }

  // El navegador solo deja pedir permiso después de que la persona toca algo:
  // se pide una sola vez, en el primer toque, si todavía no se respondió.
  if (Notification.permission === "default") {
    const pedir = () => {
      document.removeEventListener("click", pedir, true);
      document.removeEventListener("touchend", pedir, true);
      try {
        Notification.requestPermission();
      } catch {
        /* navegador viejo */
      }
    };
    document.addEventListener("click", pedir, true);
    document.addEventListener("touchend", pedir, true);
  }
}

// ¿La persona está mirando la app ahora mismo?
export const appEnPrimerPlano = () => document.visibilityState === "visible" && document.hasFocus();

// Muestra el aviso del sistema solo si la app no está en primer plano y hay permiso.
// Devuelve true si lo mostró (así la app no muestra además su propio cartel).
export async function mostrarAvisoSistema({ titulo, cuerpo, tag, pagina }) {
  if (!soporta() || Notification.permission !== "granted" || appEnPrimerPlano()) return false;
  const opciones = {
    body: cuerpo,
    tag,
    renotify: true,
    silent: true, // el sonido lo pone la app (timbre o doble campanita), para que no suenen dos
    icon: "/logo.png",
    data: { pagina },
  };
  try {
    const r = registro || (await navigator.serviceWorker?.getRegistration(SW_ALCANCE));
    if (r) {
      await r.showNotification(titulo, opciones);
      return true;
    }
  } catch {
    /* si falla, se prueba de la forma simple */
  }
  try {
    const aviso = new Notification(titulo, opciones);
    aviso.onclick = () => {
      window.focus();
      if (pagina) window.dispatchEvent(new CustomEvent("maestro-abrir-pagina", { detail: pagina }));
      aviso.close();
    };
    return true;
  } catch {
    /* el navegador no permitió mostrar el aviso */
    return false;
  }
}
