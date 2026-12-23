import assert from "node:assert/strict";
import test from "node:test";
import { aplicarCambiosArticulos, type CambioArticulo, type DepsCambios } from "./aplicarCambiosArticulos";

function memoria() {
  const filas: any[] = [];
  const deps: DepsCambios = {
    ultimo: async (plan, id) =>
      [...filas]
        .filter((f) => (plan ? f.articulo_plan_id : f.articulo_asignado_id) === id)
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0] ?? null,
    crear: async (data) => {
      const fila = { ...data, id: filas.length + 1, c_archivos_adjuntos_articulo_mantenimiento: [] };
      filas.push(fila);
      return { id: fila.id };
    },
    actualizar: async (id, data) => void Object.assign(filas.find((f) => f.id === id), data),
    registro: async (id) => filas.find((f) => f.id === id) ?? null,
    subirArchivos: async (id, archivos) =>
      void filas.find((f) => f.id === id).c_archivos_adjuntos_articulo_mantenimiento.push(...archivos),
    identidad: async () => ({ marca: "M", modelo: null, serie: null }),
    ahora: () => new Date("2026-12-22T23:00:00Z"),
  };
  return { filas, deps };
}

const cambio = (extra: Partial<CambioArticulo>): CambioArticulo => ({
  uid: "u",
  puesto_id: 1,
  articulo_id: 5,
  tipo: "Plan",
  estado: "Bueno",
  cantidad_requerida: 1,
  cantidad_real: 1,
  hora_accion: "2026-12-22T10:00:00.000Z",
  ...extra,
});

test("aplica los cambios del más viejo al más nuevo aunque lleguen desordenados", async () => {
  const { filas, deps } = memoria();
  const r = await aplicarCambiosArticulos(
    [
      cambio({ uid: "c", hora_accion: "2026-12-22T12:00:00.000Z", estado: "Bueno" }),
      cambio({ uid: "a", hora_accion: "2026-12-22T10:00:00.000Z" }),
      cambio({ uid: "b", hora_accion: "2026-12-22T11:00:00.000Z", estado: "Malo" }),
    ],
    deps,
  );
  assert.deepEqual(r.map((x) => [x.uid, x.resultado]), [["a", "creado"], ["b", "creado"], ["c", "actualizado"]]);
  assert.equal(filas.length, 2);
  assert.equal(filas[1].estado, "Bueno");
  assert.equal(filas[1].fecha_solucion, "2026-12-22T12:00:00.000Z");
  assert.deepEqual(r.map((x) => x.alerta), [false, true, false]);
});

test("descarta un cambio anterior al último mantenimiento y devuelve el vigente", async () => {
  const { filas, deps } = memoria();
  await aplicarCambiosArticulos([cambio({ hora_accion: "2026-12-22T12:00:00.000Z" })], deps);
  const [r] = await aplicarCambiosArticulos([cambio({ estado: "Malo" })], deps);
  assert.equal(r.resultado, "descartado");
  assert.equal(r.mantenimiento_id, 1);
  assert.equal(filas[0].estado, "Bueno");
});

test("reenviar el mismo lote no duplica registros ni archivos", async () => {
  const { filas, deps } = memoria();
  const lote = [
    cambio({ estado: "Malo", mantenimiento_files: [{ type: "image", extension: "jpg", original_name: "a.jpg", file_base64: "eA==" }] }),
  ];
  await aplicarCambiosArticulos(lote, deps);
  await aplicarCambiosArticulos(lote, deps);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].c_archivos_adjuntos_articulo_mantenimiento.length, 1);
});

test("un fallo en un artículo no frena a los demás y retiene sus cambios posteriores", async () => {
  const { filas, deps } = memoria();
  const crear = deps.crear;
  deps.crear = async (data) => {
    if (data.articulo_plan_id === 5) throw new Error("caído");
    return crear(data);
  };
  const r = await aplicarCambiosArticulos(
    [
      cambio({ uid: "a" }),
      cambio({ uid: "b", hora_accion: "2026-12-22T11:00:00.000Z" }),
      cambio({ uid: "c", articulo_id: 6 }),
    ],
    deps,
  );
  assert.deepEqual(r.map((x) => [x.uid, x.resultado]), [["a", "error"], ["c", "creado"], ["b", "error"]]);
  assert.equal(filas.length, 1);
});

test("si fallan los archivos se conserva el aviso y el reintento los sube sin duplicar el registro", async () => {
  const { filas, deps } = memoria();
  const subir = deps.subirArchivos;
  deps.subirArchivos = async () => {
    throw new Error("sin espacio");
  };
  const lote = [
    cambio({ estado: "Malo", mantenimiento_files: [{ type: "image", extension: "jpg", original_name: "a.jpg", file_base64: "eA==" }] }),
  ];
  const [primero] = await aplicarCambiosArticulos(lote, deps);
  assert.deepEqual([primero.resultado, primero.alerta], ["error", true]);
  deps.subirArchivos = subir;
  const [segundo] = await aplicarCambiosArticulos(lote, deps);
  assert.equal(segundo.resultado, "actualizado");
  assert.equal(filas.length, 1);
  assert.equal(filas[0].c_archivos_adjuntos_articulo_mantenimiento.length, 1);
});

for (const estado of ["Bueno", "Malo", "No está"]) {
  test(`mismo estado «${estado}»: actualiza el registro, conserva la fecha de creación y suma las imágenes`, async () => {
    const { filas, deps } = memoria();
    const foto = (n: string) => [{ type: "image", extension: "jpg", original_name: n, file_base64: "eA==" }];
    await aplicarCambiosArticulos([cambio({ estado, mantenimiento_files: foto("a.jpg") })], deps);
    const [r] = await aplicarCambiosArticulos(
      [cambio({ estado, hora_accion: "2026-12-22T11:00:00.000Z", observaciones: "nuevo", mantenimiento_files: foto("b.jpg") })],
      deps,
    );
    assert.equal(r.resultado, "actualizado");
    assert.equal(filas.length, 1);
    assert.equal(filas[0].observaciones, "nuevo");
    assert.equal(filas[0].created_at, "2026-12-22T10:00:00.000Z");
    assert.equal(filas[0].c_archivos_adjuntos_articulo_mantenimiento.length, 2);
  });
}
