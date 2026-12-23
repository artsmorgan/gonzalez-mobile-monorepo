import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const leer = (rel: string) => fs.readFileSync(path.join(__dirname, "../..", rel), "utf8");

test("marcar una actividad de inventario no crea ni envía acciones por artículo", () => {
  for (const f of ["mobile/screens/ActivitiesScreen.tsx", "mobile/App.tsx", "mobile/hooks/activitiesFunctions.ts"]) {
    assert.doesNotMatch(leer(f), /updateRevisionEquipo|type: 'update-equipo'|action\.type === 'update-equipo'/, f);
  }
});

test("la foto de la revisión viaja con los cambios del artículo", () => {
  assert.match(leer("mobile/screens/ActivitiesScreen.tsx"), /id: `foto_\$\{inv\.id\}`, type: 'image'/);
});

test("el endpoint retirado acepta sin guardar, para vaciar las colas de versiones anteriores", () => {
  const ruta = leer("server/app/api/activities/equipo/[id]/route.ts");
  assert.match(ruta, /status: true/);
  assert.doesNotMatch(ruta, /callDynamicPrisma|prisma\./);
});
