import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPendingWorkKey } from '../../mobile/hooks/cleanupGuard';
import { RECHAZOS_KEY, actualizarRechazos, claveDeAccion, claveDePeticion, motivoLegible, parseRechazos, veredicto } from '../../mobile/hooks/rechazosLogica';

const SELLO = '3f2a9c1e-1111-4222-8333-abcdefabcdef';
const api = 'https://api.test';

describe('motivo del rechazo de los pendientes', () => {
  it('el pendiente y su envío producen la misma clave', () => {
    const accion = { requestData: { __evidencia: { at: '1', id: SELLO } } };
    assert.equal(claveDeAccion('visitors_actions', accion), claveDePeticion({ url: `${api}/api/visitors`, method: 'POST', body: '{}', stampId: SELLO }));
    const marca = (url: string, body: object) => claveDePeticion({ url: `${api}${url}`, method: 'PUT', body: JSON.stringify(body), stampId: null });
    assert.equal(claveDeAccion('attendance_actions', { type: 'salida', marcaId: 5 }), marca('/api/attendance/5', { type: 'salida' }));
    assert.equal(claveDeAccion('attendance_actions', { type: 'absent_reason', marcaId: 5 }), marca('/api/attendance/5/absent-reason', {}));
    assert.equal(claveDeAccion('attendance_actions', { type: 'revert_leaving', marcaId: 5 }), marca('/api/attendance/5/revert-leaving', {}));
    assert.equal(claveDeAccion('articulos_puesto_cambios_actions', { uid: 'u1' }), 'cambio:u1');
    assert.equal(claveDeAccion('visitors_actions', { requestData: {} }), null);
    assert.equal(claveDePeticion({ url: `${api}/api/visitors`, method: 'GET', body: null, stampId: null }), null);
  });

  it('distingue aceptado, rechazado y fallo pasajero', () => {
    assert.deepEqual(veredicto(200, { status: true }), { tipo: 'aceptado' });
    assert.deepEqual(veredicto(200, { status: false, message: 'Falta la cédula' }), { tipo: 'rechazado', motivo: 'Falta la cédula' });
    assert.deepEqual(veredicto(409, { message: 'Ya has marcado la salida' }), { tipo: 'aceptado' });
    for (const s of [401, 426, 429, 503]) assert.deepEqual(veredicto(s, null), { tipo: 'ignorar' });
    assert.equal(veredicto(500, null).tipo, 'rechazado');
  });

  it('no muestra errores técnicos', () => {
    assert.match(motivoLegible(500, 'Invalid `prisma.c_visita.create()` invocation'), /fallo al procesarlo/);
    assert.match(motivoLegible(404, ''), /ya no existe/);
    assert.equal(motivoLegible(400, 'La fecha es requerida'), 'La fecha es requerida');
  });

  it('cuenta intentos, borra al aceptarse y sobrevive a las limpiezas', () => {
    const uno = actualizarRechazos(null, [['a', 'x']], 1)!;
    const dos = actualizarRechazos(uno, [['a', 'y']], 2)!;
    assert.deepEqual(parseRechazos(dos).a, { motivo: 'y', at: 2, intentos: 2 });
    assert.deepEqual(parseRechazos(actualizarRechazos(dos, [['a', null]], 3)), {});
    assert.equal(actualizarRechazos(null, [['a', null]], 3), null);
    assert.ok(isPendingWorkKey(RECHAZOS_KEY));
  });
});
