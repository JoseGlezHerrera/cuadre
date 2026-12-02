/** Direcciones públicas (GitHub Pages). Se pueden cambiar al compilar con VITE_SITE_URL. */
const site = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/+$/, "") || "https://joseglezherrera.github.io/cuadre";

export const SITE_URL = site;
export const PRIVACY_URL = `${site}/privacidad.html`;
