'use client';

import { useState } from 'react';
import { useFormStatus } from 'react-dom';

const hoy = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

function primerDiaDelMes() {
  return hoy().slice(0, 8) + '01';
}

function Enviar() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending}>
      {pending ? 'Emitiendo en ARCA…' : 'Emitir'}
    </button>
  );
}

export function FormularioFactura({
  accion,
  conceptoPorDefecto,
  limiteConsumidorFinal,
  facturas,
  puedeAnular = false,
}: {
  accion: (form: FormData) => void;
  conceptoPorDefecto: number;
  limiteConsumidorFinal: number;
  facturas: { id: number; etiqueta: string }[];
  /** Solo el contador emite notas de crédito. */
  puedeAnular?: boolean;
}) {
  const [tipo, setTipo] = useState('11');
  const [docTipo, setDocTipo] = useState('99');
  const [condicion, setCondicion] = useState('5');
  const [concepto, setConcepto] = useState(String(conceptoPorDefecto));
  const [importe, setImporte] = useState('');
  const conServicios = concepto !== '1';
  const consumidorFinal = docTipo === '99';
  const superaLimite = consumidorFinal && Number(importe) >= limiteConsumidorFinal;

  return (
    <form action={accion}>
      <div className="grilla">
        <label>
          Tipo
          <select name="tipo" value={tipo} onChange={(e) => setTipo(e.target.value)}>
            <option value="11">Factura C</option>
            {puedeAnular && <option value="13">Nota de crédito C</option>}
          </select>
        </label>
        {tipo === '13' && (
          <label>
            Factura que anula
            <select name="asociadoId" required>
              <option value="">Elegí…</option>
              {facturas.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.etiqueta}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Fecha
          <input name="fecha" type="date" defaultValue={hoy()} required />
        </label>
        <label>
          Concepto
          <select name="concepto" value={concepto} onChange={(e) => setConcepto(e.target.value)}>
            <option value="1">Productos</option>
            <option value="2">Servicios</option>
            <option value="3">Productos y servicios</option>
          </select>
        </label>
        <label>
          Importe total
          <input name="importe" type="number" step="0.01" min="0.01" required value={importe} onChange={(e) => setImporte(e.target.value)} />
        </label>
        <label>
          Receptor
          <select
            name="docTipo"
            value={docTipo}
            onChange={(e) => {
              setDocTipo(e.target.value);
              setCondicion(e.target.value === '80' ? '1' : '5');
            }}
          >
            <option value="99">Consumidor final sin identificar</option>
            <option value="96">Con DNI</option>
            <option value="80">Con CUIT</option>
          </select>
        </label>
        {!consumidorFinal && (
          <>
            <label>
              {docTipo === '80' ? 'CUIT' : 'DNI'}
              <input name="docNro" required inputMode="numeric" />
            </label>
            <label>
              {condicion === '5' ? 'Nombre (opcional)' : 'Nombre / razón social'}
              <input name="receptorNombre" required={condicion !== '5'} />
            </label>
            <label>
              Domicilio (opcional)
              <input name="receptorDomicilio" maxLength={200} />
            </label>
          </>
        )}
        <label>
          Condición frente al IVA del receptor
          <select name="condicionIvaReceptor" value={condicion} onChange={(e) => setCondicion(e.target.value)}>
            {consumidorFinal ? (
              <option value="5">Consumidor final</option>
            ) : (
              <>
                <option value="5">Consumidor final</option>
                <option value="1">IVA Responsable Inscripto</option>
                <option value="6">Responsable Monotributo</option>
                <option value="4">IVA Sujeto Exento</option>
              </>
            )}
          </select>
        </label>
        <label>
          Mail del comprador (opcional, le llega el PDF)
          <input name="receptorEmail" type="email" />
        </label>
        {conServicios && (
          <>
            <label>
              Período desde
              <input name="servicioDesde" type="date" defaultValue={primerDiaDelMes()} required />
            </label>
            <label>
              Período hasta
              <input name="servicioHasta" type="date" defaultValue={hoy()} required />
            </label>
            <label>
              Vencimiento de pago
              <input name="vencimientoPago" type="date" defaultValue={hoy()} required />
            </label>
          </>
        )}
        <label style={{ gridColumn: '1 / -1' }}>
          Descripción (aparece en el PDF)
          <input name="descripcion" maxLength={500} placeholder="Ej.: Honorarios de diciembre" />
        </label>
      </div>
      {superaLimite && (
        <div className="aviso error" style={{ marginTop: 12 }}>
          Este importe supera el límite para consumidor final sin identificar: cargá DNI o CUIT.
        </div>
      )}
      <div style={{ marginTop: 16 }}>
        <Enviar />
      </div>
    </form>
  );
}
