import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  aRefFoto,
  elegirTamanoFoto,
  esCopiaLocalBorrable,
  esFotoEnBase64,
  esRefFoto,
  esDescargaOlvidada, esTemporalBorrable,
  sacarFotosDeCacheVisitantes,
  sacarFotosDeEntregas,
  sacarFotosDeVisitantes,
} from '../../mobile/hooks/almacenamientoLogica';

const FOTO = `data:image/jpeg;base64,${'A'.repeat(2000)}`;
const FOTO_SIN_PREFIJO = '/9j/' + 'B'.repeat(2000);
const REF = 'foto_cola_abc123-xy.jpg';
const guardar = () => REF;
const leer = (rel: string) => fs.readFileSync(path.join(__dirname, '../../mobile', rel), 'utf8');

describe('fotos pendientes: archivo en lugar de base64', () => {
  it('reconoce fotos en base64 y no nombres ni direcciones', () => {
    assert.ok(esFotoEnBase64(FOTO));
    assert.ok(esFotoEnBase64(FOTO_SIN_PREFIJO));
    for (const v of [null, '', REF, 'cedula_123.jpg', `https://x/${'a'.repeat(2000)}.jpg`, 'texto '.repeat(400)]) {
      assert.equal(esFotoEnBase64(v), false, String(v).slice(0, 20));
    }
    assert.ok(esRefFoto(REF));
    assert.equal(esRefFoto('cedula_123.jpg'), false);
  });

  it('si no se puede escribir el archivo, conserva la foto', () => {
    assert.equal(aRefFoto(FOTO, () => { throw new Error('lleno'); }), FOTO);
  });

  it('convierte visitas y su copia local sin tocar lo demás', () => {
    const acciones = [{ type: 'create', requestData: { foto_cedula: FOTO, nombre: 'x', __evidencia: { at: '1' } } }];
    const [a] = sacarFotosDeVisitantes(acciones, guardar);
    assert.deepEqual(a.requestData, { foto_cedula: REF, nombre: 'x', __evidencia: { at: '1' } });
    assert.equal(sacarFotosDeCacheVisitantes([{ foto_cedula: FOTO }], guardar)[0].foto_cedula, REF);
  });

  it('convierte las dos fotos de la entrega y quita los adjuntos que no se envían', () => {
    const acciones = [{ requestData: { image_receives: FOTO_SIN_PREFIJO, image_delivery: null, articulos_puesto: '["adjunto largo"]' } }];
    const [a] = sacarFotosDeEntregas(acciones, guardar, () => '[]');
    assert.deepEqual(a.requestData, { image_receives: REF, image_delivery: null, articulos_puesto: '[]' });
  });

  it('repetir la conversión no cambia nada (mismo arreglo)', () => {
    const acciones = [{ requestData: { foto_cedula: REF } }];
    assert.equal(sacarFotosDeVisitantes(acciones, guardar), acciones);
  });

  it('las cuatro fotos se vuelven a leer antes de enviar', () => {
    const app = leer('App.tsx');
    assert.equal(app.split('fotoParaEnviar(action.requestData?.foto_cedula, true)').length - 1, 2);
    assert.ok(app.includes('fotoParaEnviar(action.requestData?.image_receives, false)'));
    assert.ok(app.includes('fotoParaEnviar(action.requestData?.image_delivery, false)'));
  });

  it('ninguna escritura de visitas guarda la foto sin convertir', () => {
    const escrituras = leer('screens/VisitorsScreen.tsx').match(/setItem\('visitors_(actions|cache)'.*/g) ?? [];
    for (const linea of escrituras) assert.match(linea, /sacarFotos|filteredActions/, linea);
  });
});

describe('tamaño de las fotos', () => {
  it('elige el mayor tamaño que no pasa de 1600, o el menor si todos pasan', () => {
    assert.equal(elegirTamanoFoto(['4000x3000', '1600x1200', '640x480']), '1600x1200');
    assert.equal(elegirTamanoFoto(['4000x3000', '3264x2448']), '3264x2448');
    assert.equal(elegirTamanoFoto(['Photo', 'High']), undefined);
  });
});

describe('limpieza antes de marcar', () => {
  it('borra copias del servidor y nunca trabajo pendiente, catálogos ni sesión', () => {
    for (const k of ['evaluations_cache', 'activities_cache', 'movimientos_activo_12_cache', 'puestos_corpo_cache_7', 'permit_request_records_cache_v2']) {
      assert.ok(esCopiaLocalBorrable(k), k);
    }
    for (const k of ['evaluations_actions', 'attendance_actions', 'marca_cache', 'current_marca', 'access_token', 'categories_cache', 'puestos_corpo_cache', 'main_structure_frag__x']) {
      assert.equal(esCopiaLocalBorrable(k), false, k);
    }
  });

  it('solo borra temporales viejos que nada pendiente cite', () => {
    const ahora = 10 * 3600_000;
    const viejo = { nombre: 'a.jpg', modificadoMs: ahora - 2 * 3600_000 };
    assert.ok(esTemporalBorrable(viejo, ahora, new Set()));
    assert.equal(esTemporalBorrable(viejo, ahora, new Set(['a.jpg'])), false);
    assert.equal(esTemporalBorrable({ nombre: 'b.jpg', modificadoMs: ahora - 60_000 }, ahora, new Set()), false);
    assert.equal(esTemporalBorrable({ nombre: 'c.jpg', modificadoMs: null }, ahora, new Set()), false);
  });

  it('las copias se borran solo antes de la entrada con conexión; los temporales, en toda marca', () => {
    const s = leer('screens/MarcarIngresoSalidaScreen.tsx');
    assert.equal(s.split('await borrarCopiasLocales()').length - 1, 1);
    assert.equal(s.split('await borrarTemporales()').length - 1, 2); // antes de marcar y al renovar el turno
    assert.match(leer('App.tsx'), /void borrarTemporales\(\);/);
  });
});

describe('renovación del turno', () => {
  it('un ingreso registrado fuera de la app también limpia', () => {
    const s = leer('screens/MarcarIngresoSalidaScreen.tsx');
    assert.match(s, /ingresoConocido = marca_cache\.id === marca_send\.id && marca_cache\.hora_entrada_digitada != null;/);
    assert.match(s, /marca_send\.hora_salida_digitada == null && !ingresoConocido\)/);
  });

  it('reconoce el instalador y las descargas para ver, no los archivos de trabajo', () => {
    for (const n of ['MonitoreApp.apk', 'planillas_doc_1.pdf', 'checklist_doc_a.jpg', 'reporte_5_1_x.xlsx', 'reportes_3_1_x.zip']) assert.ok(esDescargaOlvidada(n), n);
    for (const n of ['foto_cola_a.jpg', 'ExponentAsset-1.png', 'main_structure_cache.json']) assert.equal(esDescargaOlvidada(n), false, n);
  });
});

describe('tope de la base interna', () => {
  it('50 MB en el proyecto Android y en el plugin, y filas grandes legibles en las tres variantes', () => {
    assert.match(leer('android/gradle.properties'), /^AsyncStorage_db_size_in_MB=50\s*$/m);
    assert.match(leer('app.config.js'), /withAndroidAlmacenamiento/);
    for (const v of ['full', 'lite', 'prod']) {
      assert.match(leer(`android/app/src/${v}/java/com/abrjpo98/MonitoreApp/lite/MainApplication.kt`), /sCursorWindowSize/);
    }
  });
});
