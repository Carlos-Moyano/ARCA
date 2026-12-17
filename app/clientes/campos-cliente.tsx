import type { Cliente } from '../../lib/db/schema';

const aFechaInput = (aaaammdd: string | null | undefined) =>
  aaaammdd ? `${aaaammdd.slice(0, 4)}-${aaaammdd.slice(4, 6)}-${aaaammdd.slice(6, 8)}` : '';

const aMesInput = (aaaamm: string | null | undefined) => (aaaamm ? `${aaaamm.slice(0, 4)}-${aaaamm.slice(4, 6)}` : '');

/** Campos del formulario de alta y edición de clientes. */
export function CamposCliente({ c }: { c?: Cliente }) {
  return (
    <div className="grilla">
      <label>
        CUIT
        <input name="cuit" defaultValue={c?.cuit} required placeholder="20-12345678-9" readOnly={!!c} />
      </label>
      <label>
        Nombre o razón social
        <input name="nombre" defaultValue={c?.nombre} required />
      </label>
      <label>
        Domicilio fiscal
        <input name="domicilio" defaultValue={c?.domicilio ?? ''} />
      </label>
      <label>
        Categoría
        <input name="categoria" defaultValue={c?.categoria ?? ''} maxLength={1} placeholder="A a K" />
      </label>
      <label>
        Actividad
        <input name="actividad" defaultValue={c?.actividad ?? ''} />
      </label>
      <label>
        Superficie afectada (m²)
        <input name="superficieM2" type="number" min={0} step={1} defaultValue={c?.superficieM2 ?? ''} placeholder="Si tiene local" />
      </label>
      <label>
        Energía eléctrica anual (kWh)
        <input name="energiaKwh" type="number" min={0} step={1} defaultValue={c?.energiaKwh ?? ''} placeholder="Si tiene local" />
      </label>
      <label>
        Alquileres anuales ($)
        <input name="alquileresAnuales" type="number" min={0} step="0.01" defaultValue={c?.alquileresAnuales ?? ''} placeholder="Si alquila" />
      </label>
      <label>
        Qué factura habitualmente
        <select name="concepto" defaultValue={c?.concepto ?? 2}>
          <option value={1}>Productos</option>
          <option value={2}>Servicios</option>
          <option value={3}>Productos y servicios</option>
        </select>
      </label>
      <label>
        Punto de venta (web services)
        <input name="puntoVenta" type="number" min={1} defaultValue={c?.puntoVenta ?? ''} placeholder="Se detecta al verificar" />
      </label>
      <label>
        Ingresos Brutos (para la factura)
        <input name="ingresosBrutos" defaultValue={c?.ingresosBrutos ?? ''} placeholder="Número o Exento" />
      </label>
      <label>
        Inicio de actividades
        <input name="inicioActividades" type="date" defaultValue={aFechaInput(c?.inicioActividades)} />
      </label>
      <label>
        Alta en el monotributo (mes)
        <input name="altaMonotributo" type="month" defaultValue={aMesInput(c?.altaMonotributo)} />
      </label>
      <label>
        Email
        <input name="email" type="email" defaultValue={c?.email ?? ''} />
      </label>
      <label>
        Factura solo desde esta app
        <input type="checkbox" name="soloDesdeApp" defaultChecked={c?.soloDesdeApp ?? false} />
      </label>
      <label style={{ gridColumn: '1 / -1' }}>
        Notas internas
        <textarea name="notas" rows={2} defaultValue={c?.notas ?? ''} />
      </label>
    </div>
  );
}
