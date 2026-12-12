import type { NextConfig } from 'next';

const config: NextConfig = {
  // Paquetes de Node que no se empaquetan (WASM de PGlite, criptografía).
  serverExternalPackages: ['@electric-sql/pglite', 'node-forge', 'postgres'],
  // No generar archivos de instrucciones para agentes en la raíz del proyecto.
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default config;
