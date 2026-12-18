import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { env } from 'node:process';

/**
 * `build.importVersion`: agrega `?v=<id>` a los imports de módulos del proyecto para que el
 * navegador y los proxies (Cloudflare) no sirvan módulos viejos tras compilar: los nombres no
 * llevan hash y sin esto solo el módulo de entrada rompe caché.
 *
 * En módulos ES `/x.js?v=1` y `/x.js?v=2` son instancias distintas, así que el id tiene que ser
 * el mismo en todo el grafo: lo genera cada `--all` y lo reutilizan watch y `-f`, que solo
 * recompilan algunos archivos.
 */
export function resolveImportVersion(options: {
    enabled: boolean;
    fullBuild: boolean;
    cacheDir: string;
}): string {
    if (!options.enabled) return '';
    const file = path.join(options.cacheDir, 'import-version');
    if (options.fullBuild) {
        const id = Date.now().toString(36);
        mkdirSync(options.cacheDir, { recursive: true });
        writeFileSync(file, id);
        return id;
    }
    return existsSync(file) ? readFileSync(file, 'utf-8').trim() : '';
}

/**
 * `./m.js` → `./m.js?v=<id>`. Solo rutas locales a `.js`/`.mjs` sin query previo: los externos
 * (vendor) no, porque las librerías copiadas a vendor se importan entre sí sin versión y
 * versionarlos en la app crearía dos instancias (p. ej. dos Vue).
 */
export function withImportVersion(specifier: string): string {
    const version = env.IMPORT_VERSION;
    if (!version) return specifier;
    if (!/^(\.{1,2})?\//.test(specifier)) return specifier;
    if (specifier.includes('?') || specifier.includes('#')) return specifier;
    if (!/\.m?js$/.test(specifier)) return specifier;
    return `${specifier}?v=${version}`;
}
