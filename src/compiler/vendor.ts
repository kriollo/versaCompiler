import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { cwd, env } from 'node:process';

import { parseSync } from 'oxc-parser';

import { logger } from '../servicios/logger';
import { resolveBareFrom } from '../utils/module-resolver';
import { recordOutput } from './output-manifest';

/**
 * Salida de producción autocontenida: en --prod los imports a
 * `/node_modules/<ruta>` se reescriben a `/<outDir>/vendor/<ruta>` y el
 * archivo se copia ahí junto con sus imports relativos (misma estructura, así
 * que sus `./x.js` siguen resolviendo). Así no hace falta desplegar
 * node_modules. Se desactiva con `vendor: false` en el config.
 *
 * ponytail: copia archivos, no hace bundling. Funciona con builds ESM para
 * navegador (los que ya elige el resolver: vue.esm-browser.prod.js, etc.).
 */
const NODE_MODULES_PREFIX = '/node_modules/';

export function isVendorEnabled(): boolean {
    return env.isPROD === 'true' && env.VENDOR !== 'false';
}

/** outDir como segmento de URL: sin `./` inicial, sin `/` final, con `/` (Windows). */
function distSegment(): string {
    return (env.PATH_DIST || './dist')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '')
        .replace(/\/$/, '');
}

function vendorRoot(): string {
    return path.join(cwd(), distSegment(), 'vendor');
}

/**
 * Las copias de un `.mjs` se publican como `.mjs.js`: el .htaccess de los proyectos bloquea `.mjs` en Apache y el
 * router de desarrollo de PHP no los sirve (con `.js` no choca con el `x.js` CommonJS del mismo paquete).
 */
const servible = (rel: string): string =>
    rel.endsWith('.mjs') ? `${rel}.js` : rel;

/** `/node_modules/vue/x.js` → `/dist/vendor/vue/x.js` (o null si no aplica). */
export function toVendorUrl(webPath: string): string | null {
    if (!webPath.startsWith(NODE_MODULES_PREFIX)) return null;
    return `/${distSegment()}/vendor/${servible(webPath.slice(NODE_MODULES_PREFIX.length))}`;
}

const copied = new Set<string>();

/** Olvida qué archivos ya se copiaron (al inicio de cada --all y en tests). */
export function resetVendorCache(): void {
    copied.clear();
    devNeedsCopy.clear();
    devCopied.clear();
    avisados.clear();
}

/** Resuelve un import bare (`vue`) a su ruta web (`/node_modules/vue/...`). */
export type BareResolver = (
    specifier: string,
    importer: string,
) => Promise<string | null>;

/**
 * Copia `node_modules/<rel>` a `<outDir>/vendor/<rel>` y, recursivamente, sus
 * imports relativos. Los imports bare dentro del archivo (`from "vue"`) se
 * resuelven con `resolveBare` y se reescriben a su ruta en vendor: si no, el
 * navegador no podría resolverlos o (con un importmap) cargaría otra copia de
 * Vue y se romperían inject/reactividad.
 */
export async function copyVendorFile(
    webPath: string,
    resolveBare?: BareResolver,
): Promise<void> {
    if (!webPath.startsWith(NODE_MODULES_PREFIX)) return;
    const rel = webPath.slice(NODE_MODULES_PREFIX.length).split(/[?#]/)[0]!;
    const source = path.join(cwd(), 'node_modules', rel);
    const target = path.join(vendorRoot(), servible(rel));
    // existsSync: si se borró outDir entre builds (API, --watch) hay que recopiar
    if (copied.has(source) && existsSync(target)) return;
    copied.add(source);

    try {
        await mkdir(path.dirname(target), { recursive: true });
        if (!/\.m?js$/.test(source)) {
            await copyFile(source, target);
            recordOutput(target);
            return;
        }
    } catch (error) {
        logger.warn(
            `⚠️ vendor: no se pudo copiar ${rel}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
    }

    let code: string;
    try {
        code = await readFile(source, 'utf-8');
    } catch (error) {
        logger.warn(
            `⚠️ vendor: no se pudo leer ${rel}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return;
    }
    const requests = moduleRequests(code, source, raw =>
        logger.warn(
            `⚠️ vendor: ${rel} tiene un import() dinámico no literal (${raw.slice(0, 40)}): sus chunks no se copian`,
        ),
    );

    const replacements: Array<{ start: number; end: number; value: string }> =
        [];
    for (const request of requests) {
        if (request.value.startsWith('./') || request.value.startsWith('../')) {
            const dep = path.posix.join(path.posix.dirname(rel), request.value);
            await copyVendorFile(`${NODE_MODULES_PREFIX}${dep}`, resolveBare);
            if (dep.endsWith('.mjs')) {
                replacements.push({
                    start: request.start,
                    end: request.end,
                    value: JSON.stringify(servible(request.value)),
                });
            }
            continue;
        }
        if (/^(https?:|data:|\/)/.test(request.value)) continue;
        // Primero desde la raíz (misma URL que usa la app: una sola instancia de Vue); si no está ahí, como Node
        // desde el paquete que lo importa (dependencias transitivas con pnpm)
        const resolved =
            (resolveBare ? await resolveBare(request.value, source) : null) ??
            resolveBareFrom(request.value, source);
        const vendorUrl = resolved ? toVendorUrl(resolved) : null;
        if (!resolved || !vendorUrl) {
            logger.warn(
                `⚠️ vendor: ${rel} importa "${request.value}" (import bare) y no se pudo resolver: el navegador no podrá cargarlo`,
            );
            continue;
        }
        await copyVendorFile(resolved, resolveBare);
        replacements.push({
            start: request.start,
            end: request.end,
            value: JSON.stringify(vendorUrl),
        });
    }

    code = applyReplacements(code, replacements);
    try {
        await writeFile(target, code, 'utf-8');
        recordOutput(target);
    } catch (error) {
        logger.warn(
            `⚠️ vendor: no se pudo escribir ${rel}: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

type ModuleRequest = { value: string; start: number; end: number };

/**
 * Los literales de import/export (estáticos y `import('…')`) de un módulo JS, una vez por posición. Un import
 * dinámico no literal se informa con `onDynamic` (no se puede resolver).
 */
function moduleRequests(
    code: string,
    source: string,
    onDynamic?: (raw: string) => void,
): ModuleRequest[] {
    const { module } = parseSync(source, code, {
        sourceType: 'module',
        lang: 'js',
    });
    const requests: ModuleRequest[] = [];
    const seen = new Set<string>();
    const addLiteral = (start: number, end: number) => {
        // oxc-parser entrega `import { default as x } from '…'` en staticImports y también en
        // staticExports: sin deduplicar por posición, el mismo literal se reemplaza dos veces y la
        // segunda reescritura (con los offsets originales, ya desplazados) deja la cola del path
        // nuevo pegada (`…core.esm.js"pexcharts/dist/core.esm.js"` en apexcharts). Como en transforms.
        const key = `${start}:${end}`;
        if (seen.has(key)) return;
        seen.add(key);
        const m = /^(['"])(.*)\1$/.exec(code.slice(start, end));
        if (m) requests.push({ value: m[2]!, start, end });
    };
    for (const i of module.staticImports) {
        addLiteral(i.moduleRequest.start, i.moduleRequest.end);
    }
    for (const e of module.staticExports) {
        for (const entry of e.entries) {
            if (entry.moduleRequest) {
                addLiteral(entry.moduleRequest.start, entry.moduleRequest.end);
            }
        }
    }
    for (const d of module.dynamicImports) {
        const raw = code.slice(d.moduleRequest.start, d.moduleRequest.end);
        if (/^['"]/.test(raw))
            addLiteral(d.moduleRequest.start, d.moduleRequest.end);
        else onDynamic?.(raw);
    }
    return requests;
}

function applyReplacements(
    code: string,
    replacements: Array<{ start: number; end: number; value: string }>,
): string {
    for (const r of replacements.sort((a, b) => b.start - a.start)) {
        code = code.slice(0, r.start) + r.value + code.slice(r.end);
    }
    return code;
}

/** Desarrollo: si cada archivo de node_modules necesita ir a vendor (memo por ruta web). */
const devNeedsCopy = new Map<string, boolean>();
/** Desarrollo: archivos ya escritos (o escribiéndose: imports circulares) en vendor en este proceso. */
const devCopied = new Set<string>();
const devEnCurso = new Set<string>();

const esBare = (value: string): boolean =>
    !/^(\.{1,2}\/|\/|https?:|data:)/.test(value);

/**
 * Las copias de desarrollo van aparte de las de --prod (`<outDir>/vendor-dev/`): `vendor/` puede estar versionado
 * (copias de producción, librerías puestas a mano) y una copia de desarrollo, que apunta a /node_modules, no debe
 * pisarlo ni terminar en un commit. La carpeta lleva su propio .gitignore.
 */
function devVendorRoot(): string {
    return path.join(cwd(), distSegment(), 'vendor-dev');
}

function devVendorUrl(webPath: string): string {
    return `/${distSegment()}/vendor-dev/${servible(webPath.slice(NODE_MODULES_PREFIX.length))}`;
}

async function leerModulo(rel: string): Promise<string | null> {
    try {
        return await readFile(path.join(cwd(), 'node_modules', rel), 'utf-8');
    } catch {
        return null;
    }
}

/**
 * ¿Hay que servir este archivo de node_modules desde vendor en desarrollo? Sí si importa algo por nombre
 * (`from "apexcharts/core"`) o si importa, por ruta relativa, un archivo que lo necesita. Lo demás (Vue y la mayoría
 * de los paquetes) se sigue sirviendo desde /node_modules.
 */
async function needsDevCopy(
    webPath: string,
    resolveBare: BareResolver,
): Promise<boolean> {
    const known = devNeedsCopy.get(webPath);
    if (known !== undefined) return known;
    // Ciclos de imports relativos: mientras se calcula, cuenta como «no» y el resultado final lo corrige
    devNeedsCopy.set(webPath, false);
    const rel = webPath.slice(NODE_MODULES_PREFIX.length).split(/[?#]/)[0]!;
    const code = /\.m?js$/.test(rel) ? await leerModulo(rel) : null;
    // Un .mjs siempre va a vendor-dev (como .mjs.js): servido desde /node_modules no carga (ver servible)
    let needs = rel.endsWith('.mjs');
    if (!needs && code !== null) {
        for (const request of moduleRequests(code, rel)) {
            if (esBare(request.value)) {
                needs = true;
                break;
            }
            if (
                request.value.startsWith('./') ||
                request.value.startsWith('../')
            ) {
                const dep = `${NODE_MODULES_PREFIX}${path.posix.join(path.posix.dirname(rel), request.value)}`;
                if (await needsDevCopy(dep, resolveBare)) {
                    needs = true;
                    break;
                }
            }
        }
    }
    devNeedsCopy.set(webPath, needs);
    return needs;
}

const avisados = new Set<string>();

/**
 * Un import de un paquete que solo publica CommonJS (`module.exports`/`require`) no carga en el navegador
 * (no hay bundler que lo convierta): se avisa al compilar, una vez por archivo, en vez de fallar en runtime.
 */
export async function avisarSiCommonJS(webPath: string): Promise<void> {
    if (!webPath.startsWith(NODE_MODULES_PREFIX) || avisados.has(webPath))
        return;
    avisados.add(webPath);
    const rel = webPath.slice(NODE_MODULES_PREFIX.length).split(/[?#]/)[0]!;
    if (!/\.(c?js)$/.test(rel)) return;
    const code = await leerModulo(rel);
    if (code === null) return;
    const { module } = parseSync(rel, code, {
        sourceType: 'module',
        lang: 'js',
    });
    if (
        module.hasModuleSyntax ||
        !/\bmodule\.exports\b|\bexports\.\w+\s*=|\brequire\s*\(/.test(code)
    )
        return;
    logger.warn(
        `⚠️  ${rel} es CommonJS: el navegador no puede importarlo sin un bundler. Usa un build ESM del paquete (campo "module" o "exports" → "import") o una alternativa con ESM.`,
    );
}

/**
 * Desarrollo (sin --prod): la ruta con la que el navegador debe cargar `/node_modules/<archivo>`.
 *
 * Un build ESM hecho para un bundler importa paquetes por nombre (apexcharts 7+: `from "apexcharts/core"`), y el
 * navegador no los resuelve sin un importmap; quien sirva /node_modules (PHP, nginx o el servidor de desarrollo) lo
 * entrega tal cual. Esos archivos se copian a `<outDir>/vendor-dev/` con cada import reescrito a la ruta definitiva del
 * archivo importado (vendor si también lo necesita, /node_modules si no). Así cada archivo tiene una sola URL y no
 * se cargan dos copias del mismo módulo (Vue sigue en /node_modules, igual que en el resto del código de desarrollo).
 */
export function devModuleUrl(
    webPath: string,
    resolveBare: BareResolver,
): Promise<string> {
    if (!webPath.startsWith(NODE_MODULES_PREFIX) || env.VENDOR === 'false')
        return Promise.resolve(webPath);
    // Los archivos se compilan en paralelo: sin la cola, uno leía el «no» provisional de needsDevCopy (o la URL de
    // una copia a medio escribir) mientras otro analizaba el mismo paquete, y quedaban imports a /node_modules
    // mezclados con imports a vendor-dev (dos copias del paquete) y errores de «no existe el archivo importado».
    const turno = devCola.then(() => devModuleUrlEnCola(webPath, resolveBare));
    devCola = turno.catch(() => {});
    return turno;
}

/** Cola de devModuleUrl: los análisis y copias de vendor-dev van de a uno (son pocos y quedan memorizados). */
let devCola: Promise<unknown> = Promise.resolve();

async function devModuleUrlEnCola(
    webPath: string,
    resolveBare: BareResolver,
): Promise<string> {
    if (!webPath.startsWith(NODE_MODULES_PREFIX)) return webPath;
    if (!(await needsDevCopy(webPath, resolveBare))) return webPath;
    const vendorUrl = devVendorUrl(webPath);
    const rel = webPath.slice(NODE_MODULES_PREFIX.length).split(/[?#]/)[0]!;
    const destino = path.join(devVendorRoot(), servible(rel));
    // existsSync: si se borró outDir entre builds (--co, --watch) hay que recopiar
    if (
        devCopied.has(webPath) &&
        (devEnCurso.has(webPath) || existsSync(destino))
    )
        return vendorUrl;
    devCopied.add(webPath);
    devEnCurso.add(webPath);
    try {
        return await escribirDev(webPath, rel, destino, vendorUrl, resolveBare);
    } finally {
        devEnCurso.delete(webPath);
    }
}

async function escribirDev(
    webPath: string,
    rel: string,
    destino: string,
    vendorUrl: string,
    resolveBare: BareResolver,
): Promise<string> {
    const code = await leerModulo(rel);
    if (code === null) return webPath;
    const source = path.join(cwd(), 'node_modules', rel);
    const replacements: Array<{ start: number; end: number; value: string }> =
        [];
    for (const request of moduleRequests(code, source)) {
        let target: string | null = null;
        if (request.value.startsWith('./') || request.value.startsWith('../')) {
            target = `${NODE_MODULES_PREFIX}${path.posix.join(path.posix.dirname(rel), request.value)}`;
        } else if (esBare(request.value)) {
            target =
                (await resolveBare(request.value, source)) ??
                resolveBareFrom(request.value, source);
            if (!target) {
                logger.warn(
                    `⚠️ vendor: ${rel} importa "${request.value}" (import bare) y no se pudo resolver: el navegador no podrá cargarlo`,
                );
                continue;
            }
        }
        if (!target?.startsWith(NODE_MODULES_PREFIX)) continue;
        replacements.push({
            start: request.start,
            end: request.end,
            value: JSON.stringify(
                await devModuleUrlEnCola(target, resolveBare),
            ),
        });
    }
    try {
        await mkdir(path.dirname(destino), { recursive: true });
        await writeFile(
            destino,
            applyReplacements(code, replacements),
            'utf-8',
        );
        recordOutput(destino);
        const ignorar = path.join(devVendorRoot(), '.gitignore');
        if (!existsSync(ignorar))
            await writeFile(
                ignorar,
                '# Generado por versaCompiler (desarrollo): no versionar\n*\n',
                'utf-8',
            );
        recordOutput(ignorar);
    } catch (error) {
        logger.warn(
            `⚠️ vendor: no se pudo escribir ${rel}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return webPath;
    }
    return vendorUrl;
}
