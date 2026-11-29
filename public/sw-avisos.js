// Service worker solo para los avisos del sistema de Distribuidora Maestro.
// No guarda nada en caché ni intercepta pedidos de la app.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Al tocar el aviso: se trae al frente la pestaña de la app (o se abre una) y se va a la sección
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const pagina = e.notification.data?.pagina;
  e.waitUntil(
    (async () => {
      const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const app = ventanas.find((v) => new URL(v.url).origin === self.location.origin);
      if (app) {
        await app.focus();
        if (pagina) app.postMessage({ tipo: "abrir-pagina", pagina });
        return;
      }
      await self.clients.openWindow("/");
    })(),
  );
});
