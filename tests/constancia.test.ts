import { describe, expect, it } from 'vitest';
import { cuerpoSoap } from '../lib/arca/xml';
import { detalleConstancia, periodoLegible } from '../lib/arca/padron';

const sobre = (cuerpo: string) =>
  `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><ns2:getPersona_v2Response xmlns:ns2="http://a5.soap.ws.server.puc.sr/"><personaReturn>${cuerpo}</personaReturn></ns2:getPersona_v2Response></soap:Body></soap:Envelope>`;

const personaDe = (cuerpo: string) => cuerpoSoap(sobre(cuerpo)).getPersona_v2Response.personaReturn;

describe('constancia de inscripción', () => {
  it('ordena una persona monotributista con un solo impuesto y una sola actividad', () => {
    const p = personaDe(`
      <datosGenerales><idPersona>20111111112</idPersona><tipoPersona>FISICA</tipoPersona><estadoClave>ACTIVO</estadoClave>
        <domicilioFiscal><direccion>CALLE 1</direccion><localidad>ROSARIO</localidad><descripcionProvincia>SANTA FE</descripcionProvincia></domicilioFiscal>
      </datosGenerales>
      <datosMonotributo>
        <actividadMonotributista><descripcionActividad>SERVICIOS</descripcionActividad><idActividad>620100</idActividad><orden>1</orden><periodo>202605</periodo></actividadMonotributista>
        <categoriaMonotributo><descripcionCategoria>A - LOCACIONES</descripcionCategoria><idCategoria>1</idCategoria><periodo>202605</periodo></categoriaMonotributo>
        <impuesto><descripcionImpuesto>MONOTRIBUTO</descripcionImpuesto><estadoImpuesto>AC</estadoImpuesto><idImpuesto>20</idImpuesto><periodo>202605</periodo></impuesto>
      </datosMonotributo>`);
    const d = detalleConstancia(p);
    expect(d.categoria).toMatchObject({ id: '1', periodo: '202605' });
    expect(d.actividadesMonotributo).toHaveLength(1);
    expect(d.impuestosMonotributo).toEqual([{ id: '20', descripcion: 'MONOTRIBUTO', periodo: '202605', estado: 'AC', motivo: undefined }]);
    expect(d.candidatasDeAlta.map((c) => c.periodo)).toEqual(['202605', '202605']);
    expect(d.datosGenerales).toContainEqual(['Domicilio fiscal', 'CALLE 1, ROSARIO, SANTA FE']);
    expect(d.regimenes).toEqual([]);
  });

  it('acepta varios impuestos y caracterizaciones, y no falla sin monotributo', () => {
    const p = personaDe(`
      <datosGenerales><idPersona>20222222223</idPersona>
        <caracterizacion><descripcionCaracterizacion>ACTIVO</descripcionCaracterizacion><idCaracterizacion>1</idCaracterizacion><periodo>202001</periodo></caracterizacion>
        <caracterizacion><descripcionCaracterizacion>OTRA</descripcionCaracterizacion><idCaracterizacion>2</idCaracterizacion><periodo>202101</periodo></caracterizacion>
      </datosGenerales>
      <datosRegimenGeneral><impuesto><descripcionImpuesto>IVA</descripcionImpuesto><idImpuesto>30</idImpuesto><periodo>202001</periodo></impuesto>
        <impuesto><descripcionImpuesto>GANANCIAS</descripcionImpuesto><idImpuesto>10</idImpuesto><periodo>202001</periodo></impuesto></datosRegimenGeneral>`);
    const d = detalleConstancia(p);
    expect(d.categoria).toBeUndefined();
    expect(d.impuestosRegimenGeneral).toHaveLength(2);
    expect(d.caracterizaciones).toHaveLength(2);
    expect(d.impuestosMonotributo).toEqual([]);
  });

  it('formatea períodos', () => {
    expect(periodoLegible('202605')).toBe('05/2026');
    expect(periodoLegible('20260315')).toBe('15/03/2026');
    expect(periodoLegible(undefined)).toBe('-');
  });
});
