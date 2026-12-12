/**
 * Consulta la constancia de inscripción de un CUIT.
 *   npm run arca:padron -- 20xxxxxxxxx [--crudo]
 */
import 'dotenv/config';
import { configDesdeEntorno } from '../lib/arca/config.js';
import { consultarPadron } from '../lib/arca/padron.js';
import { ErrorArca } from '../lib/arca/xml.js';

const [cuit] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!cuit) {
  console.error('Uso: npm run arca:padron -- <CUIT>');
  process.exit(1);
}

consultarPadron(configDesdeEntorno(), cuit)
  .then(({ crudo, ...datos }) => {
    console.dir(datos, { depth: 5 });
    if (process.argv.includes('--crudo')) console.dir(crudo, { depth: 10 });
  })
  .catch((e) => {
    console.error('ERROR:', e instanceof ErrorArca ? e.errores : e.message ?? e);
    process.exit(1);
  });
