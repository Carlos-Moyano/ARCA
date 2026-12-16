import type { NextConfig } from 'next';

/** Cabeceras de seguridad para todas las páginas. Sin Content-Security-Policy: Next inserta scripts propios y pide nonces. */
const CABECERAS = [
  // Los enlaces con códigos (como el de conectar Mercado Pago) no se filtran a otros sitios por el Referer.
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  // La app no se muestra dentro de otra página.
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Strict-Transport-Security', value: 'max-age=15552000; includeSubDomains' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
];

const config: NextConfig = {
  // Paquetes de Node que no se empaquetan (WASM de PGlite, criptografía).
  serverExternalPackages: ['@electric-sql/pglite', 'node-forge', 'postgres'],
  // No generar archivos de instrucciones para agentes en la raíz del proyecto.
  agentRules: false,
  // Las descargas de Mis Comprobantes de varios clientes superan el límite de 1 MB por defecto.
  experimental: { agentUpgrade: false, serverActions: { bodySizeLimit: '6mb' } },
  async headers() {
    return [{ source: '/:path*', headers: CABECERAS }];
  },
};

export default config;
