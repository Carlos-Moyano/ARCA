import { exigirUsuario } from '../../../lib/web/sesion';
import { crearClienteAccion } from '../acciones';
import { CamposCliente } from '../campos-cliente';
import { Aviso } from '../../componentes';

export default async function NuevoCliente({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await exigirUsuario(['contador', 'colaborador']);
  const { error } = await searchParams;
  return (
    <>
      <h1>Nuevo cliente</h1>
      <Aviso error={error} />
      <form action={crearClienteAccion} className="tarjeta">
        <p className="suave">
          Con el CUIT alcanza para empezar: después podés completar el resto desde ARCA con un botón.
        </p>
        <CamposCliente />
        <div style={{ marginTop: 16 }}>
          <button type="submit">Crear cliente</button>
        </div>
      </form>
    </>
  );
}
