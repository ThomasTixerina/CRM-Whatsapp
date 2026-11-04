// URL pública de la aplicación. Nunca se deriva de `request.url` (el header
// Host lo controla el cliente y permitiría open redirects): en producción
// `APP_URL` es la fuente de verdad y en desarrollo cae a localhost.
export function appUrl(pathname: string): URL {
  const base = (process.env.APP_URL ?? "").trim() || "http://localhost:3000";
  return new URL(pathname, base);
}
