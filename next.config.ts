import type { NextConfig } from 'next';

const config: NextConfig = {
  // Paquetes de Node que no se empaquetan (WASM de PGlite, criptografía).
  serverExternalPackages: ['@electric-sql/pglite', 'node-forge', 'postgres'],
  // No generar archivos de instrucciones para agentes en la raíz del proyecto.
  agentRules: false,
  // Las descargas de Mis Comprobantes de varios clientes superan el límite de 1 MB por defecto.
  experimental: { agentUpgrade: false, serverActions: { bodySizeLimit: '6mb' } },
};

export default config;
