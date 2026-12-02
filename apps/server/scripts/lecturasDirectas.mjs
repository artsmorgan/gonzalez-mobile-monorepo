#!/usr/bin/env node
// Actualiza el baseline de lecturas directas (#244). Se corre desde apps/server después de migrar lecturas a `utils/proveedorDatos/`:
//   node --import tsx scripts/lecturasDirectas.mjs
import fs from "node:fs";
import { ARCHIVO_BASELINE, contarLecturasDirectas } from "../utils/proveedorDatos/lecturasDirectas.ts";

const cuenta = contarLecturasDirectas();
fs.writeFileSync(ARCHIVO_BASELINE, JSON.stringify(cuenta, null, 2) + "\n");
console.log(`${Object.keys(cuenta).length} archivos, ${Object.values(cuenta).reduce((a, b) => a + b, 0)} lecturas directas`);
