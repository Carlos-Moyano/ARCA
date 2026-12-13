import { exigirUsuario } from '../../../lib/web/sesion';
import { crearClienteAccion, crearDesdePadronAccion } from '../acciones';
import { CamposCliente } from '../campos-cliente';
import { Aviso } from '../../componentes';

export default async function NuevoCliente({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await exigirUsuario(['contador', 'colaborador']);
  const { error } = await searchParams;
  return (
    <>
      <h1>Nuevo cliente</h1>
      <Aviso error={error} />
      <form action={crearDesdePadronAccion} className="tarjeta">
        <h2>Con el CUIT, desde ARCA</h2>
        <p className="suave">Trae nombre, domicilio, categoría y actividad de la constancia de inscripción.</p>
        <div className="fila">
          <input name="cuit" required placeholder="20-12345678-9" aria-label="CUIT" />
          <button type="submit">Buscar en ARCA y crear</button>
        </div>
      </form>
      <form action={crearClienteAccion} className="tarjeta">
        <h2>O cargalo a mano</h2>
        <CamposCliente />
        <div style={{ marginTop: 16 }}>
          <button type="submit">Crear cliente</button>
        </div>
      </form>
    </>
  );
}
