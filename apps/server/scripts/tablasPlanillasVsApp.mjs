#!/usr/bin/env node
// Regenera docs/tablas-planillas-vs-app.md (#242). Se corre desde apps/server: node --import tsx scripts/tablasPlanillasVsApp.mjs
import fs from "node:fs";
import { clasificarTablas, documentoDeTablas } from "../utils/tablasPorOrigen.ts";

const original = fs.readFileSync("docs/schema-original.txt", "utf8");
const servidor = fs.readFileSync("app/prisma/schema.prisma", "utf8");
const c = clasificarTablas(original, servidor);
if (c.planillasAusentes.length) console.warn(`Tablas de Planillas que ya no están en el esquema del servidor: ${c.planillasAusentes.join(", ")}`);
fs.writeFileSync("docs/tablas-planillas-vs-app.md", documentoDeTablas(c));
console.log(`Planillas: ${c.planillas.length} · App: ${c.app.length}`);
