/**
 * Casilla opcional «llave devuelta» de `e_movimiento_llave.llave_devuelta` (#253): NULL = no se indicó, 1 = devuelta, 0 = no devuelta.
 *
 * - `undefined`: el campo no vino en la petición (al editar, se conserva lo que ya había).
 * - `null`: vacío o un valor que no es una casilla («sin indicar»).
 * - `true` / `false`: la casilla, venga como booleano, texto («true», «sí», «no») o número (1 / 0).
 */
export function llaveDevueltaDeEntrada(v: unknown): boolean | null | undefined {
    if (v === undefined) return undefined;
    if (v === true || v === 1) return true;
    if (v === false || v === 0) return false;
    if (typeof v === "string") {
        const s = v.trim().toLowerCase();
        if (["true", "1", "si", "sí"].includes(s)) return true;
        if (["false", "0", "no"].includes(s)) return false;
    }
    return null;
}

/** Texto para la bitácora; `null` si no se indicó (no se inventa un «no devuelta» para los movimientos anteriores). */
export function textoLlaveDevuelta(v: unknown): string | null {
    const b = llaveDevueltaDeEntrada(v);
    return b === true ? "Llave devuelta" : b === false ? "Llave no devuelta" : null;
}
