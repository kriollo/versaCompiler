import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process, { cwd } from 'node:process';

/**
 * Registro de los archivos que VersaCompiler escribe en `outDir`. `--cleanOutput`
 * borra solo lo registrado: `outDir` suele ser `public/` y comparte carpeta con
 * imágenes, `.htaccess`, `index.php` y librerías puestas a mano.
 */
export function outputManifestPath(): string {
    return path.join(
        cwd(),
        'node_modules',
        '.cache',
        'versacompiler',
        'output-manifest.json',
    );
}

let outputs: Set<string> | null = null;
/** Registro cargado en memoria: si cambia `cwd` (API, tests) se recarga. */
let loadedFrom = '';
let timer: ReturnType<typeof setTimeout> | null = null;
let exitHooked = false;

const rel = (file: string) =>
    path.relative(cwd(), path.resolve(file)).replace(/\\/g, '/');

function load(): Set<string> {
    const file = outputManifestPath();
    if (outputs && loadedFrom === file) return outputs;
    loadedFrom = file;
    try {
        const list = JSON.parse(readFileSync(file, 'utf-8'));
        outputs = new Set(Array.isArray(list) ? list : []);
    } catch {
        outputs = new Set();
    }
    return outputs;
}

/** Lista registrada (rutas relativas a `cwd`), o `null` si nunca se creó el registro. */
export function readOutputManifest(): string[] | null {
    const fresh = !outputs || loadedFrom !== outputManifestPath();
    if (fresh && !existsSync(outputManifestPath())) return null;
    return [...load()];
}

/** Guarda el registro ya (al terminar `--all` o antes de salir). */
export function flushOutputManifest(): void {
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    if (!outputs) return;
    const file = loadedFrom;
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify([...outputs].sort(), null, 2));
}

/** Registra un archivo escrito por el compilador (guardado diferido para el modo watch). */
export function recordOutput(file: string): void {
    const set = load();
    const key = rel(file);
    if (set.has(key)) return;
    set.add(key);
    if (!exitHooked) {
        // `--file` y salidas sin `saveCache`: el timer es `unref` y no alcanza a correr
        exitHooked = true;
        process.once('exit', flushOutputManifest);
    }
    if (timer) return;
    timer = setTimeout(flushOutputManifest, 200);
    timer.unref?.();
}

/** Reemplaza el registro (tras limpiar `outDir` quedan solo las salidas de fuera). */
export function replaceOutputManifest(keep: string[]): void {
    load();
    outputs = new Set(keep);
    flushOutputManifest();
}
