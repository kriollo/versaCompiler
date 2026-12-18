import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { cwd, env } from 'node:process';

import { parser } from '../parser';
import { collectStaticModuleRequests, getParsedPathAlias } from '../transforms';

import { ModuleGraph } from './module-graph';
import { PluginDriver } from './plugin-driver';
import type {
    HotUpdateArgs,
    HotUpdateResult,
    Plugin,
    StructuredError,
    TransformResult,
} from './types';

export type PipelineResult = {
    code: string;
    loader: 'js' | 'ts' | 'vue' | 'json' | 'css' | 'text';
    meta?: Record<string, unknown>;
    dependencies: string[];
    errors: string[];
    diagnostics?: StructuredError[];
};

function guessLoader(filePath: string) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.vue') return 'vue' as const;
    if (ext === '.ts') return 'ts' as const;
    if (ext === '.json') return 'json' as const;
    if (ext === '.css') return 'css' as const;
    return 'js' as const;
}

function getAstType(loader: string) {
    return loader === 'ts' ? 'ts' : 'js';
}

// Imports, re-exports (`export … from`) e `import('literal')`. En oxc el moduleRequest de un import dinámico
// es solo un rango: el valor se lee del código (un template o una variable no se puede seguir).
function collectModuleRequests(ast: any, code: string): string[] {
    const requests = collectStaticModuleRequests(ast).map(r => r.value);
    for (const item of ast?.module?.dynamicImports || []) {
        const { start, end } = item?.moduleRequest ?? {};
        if (typeof start !== 'number' || typeof end !== 'number') continue;
        const literal = /^(['"])([^'"]*)\1$/.exec(code.slice(start, end));
        if (literal) requests.push(literal[2]!);
    }
    return requests;
}

// Resuelve un specifier con alias (ej. "@/utils/foo") a su path de origen
// bajo la raíz del proyecto, usando pathsAlias (env.PATH_ALIAS, cacheado por
// transforms.ts). Distinto de getOptimizedAliasPath/resolveModuleRequest en
// transforms.ts, que resuelven hacia el path de OUTPUT (dist) para reescribir
// imports en el código compilado; aquí necesitamos el archivo FUENTE para el
// grafo de dependencias (cascade invalidation / HMR).
function resolveAliasedImport(specifier: string): string | null {
    const pathAlias = getParsedPathAlias() as Record<string, string[]> | null;
    if (!pathAlias) return null;

    for (const [alias, targets] of Object.entries(pathAlias)) {
        const aliasPattern = alias.replace('*', '');
        if (!specifier.startsWith(aliasPattern)) continue;
        const target = Array.isArray(targets) ? targets[0] : undefined;
        if (!target) continue;
        const relativePath = specifier.slice(aliasPattern.length);
        return path.resolve(
            cwd(),
            target.replace(/^\.[/\\]/, ''),
            relativePath,
        );
    }
    return null;
}

// El grafo se construye sobre el código YA transformado, donde los imports
// apuntan al output (`./b.js`, `/dist/lib/b.js`). Hay que llevarlos de vuelta
// al archivo fuente para que las claves coincidan con las del watcher.
function distToSource(specifier: string): string {
    if (!env.PATH_DIST || !env.PATH_SOURCE) return path.normalize(specifier);
    const distPrefix = `/${env.PATH_DIST.replace(/^\.[/\\]/, '').replace(/[/\\]$/, '')}/`;
    if (!specifier.startsWith(distPrefix)) return path.normalize(specifier);
    return path.resolve(
        cwd(),
        env.PATH_SOURCE,
        specifier.slice(distPrefix.length),
    );
}

// Un alias puede apuntar fuera de PATH_SOURCE (`e@/*` → examples/): su import compilado queda bajo PATH_DIST
// (`/dist/js/x.js`) igual que uno de src/. ¿Existe ese archivo en la carpeta de algún alias?
async function existeEnRaizDeAlias(specifier: string): Promise<boolean> {
    const pathAlias = getParsedPathAlias() as Record<
        string,
        string[] | string
    > | null;
    if (!pathAlias || !env.PATH_DIST) return false;
    const distPrefix = `/${env.PATH_DIST.replace(/^\.[/\\]/, '').replace(/[/\\]$/, '')}/`;
    const limpio = specifier.split(/[?#]/)[0]!;
    if (!limpio.startsWith(distPrefix)) return false;
    const rel = limpio.slice(distPrefix.length).replace(/\.js$/, '');
    for (const targets of Object.values(pathAlias)) {
        for (const target of Array.isArray(targets) ? targets : [targets]) {
            const base = path.resolve(cwd(), target.replace(/\*$/, ''), rel);
            for (const ext of [
                '',
                '.ts',
                '.vue',
                '.js',
                '.mjs',
                '.cjs',
                '.json',
            ]) {
                if (await fileExists(base + ext)) return true;
            }
        }
    }
    return false;
}

async function fileExists(filePath: string): Promise<boolean> {
    try {
        await stat(filePath);
        return true;
    } catch {
        return false;
    }
}

async function resolveLocalImport(
    importer: string,
    specifier: string,
): Promise<string | null> {
    // `?v=<id>` (build.importVersion), `?inline`, `#x`: el archivo es la ruta sin query ni hash
    specifier = specifier.split(/[?#]/)[0]!;
    let base: string;
    if (specifier.startsWith('/')) {
        base = distToSource(specifier);
    } else if (specifier.startsWith('.')) {
        base = path.resolve(path.dirname(importer), specifier);
    } else {
        const aliased = resolveAliasedImport(specifier);
        if (!aliased) return null;
        base = aliased;
    }

    const ext = path.extname(base);
    if (ext && ext !== '.js') return base;
    if (ext === '.js') {
        if (await fileExists(base)) return base;
        // `./b.js` reescrito por transforms: el fuente es b.ts / b.vue / ...
        base = base.slice(0, -ext.length);
        // `./data.json.js` (módulo de un asset): el fuente es data.json
        if (path.extname(base) && (await fileExists(base))) return base;
    }

    const candidates = [
        `${base}.ts`,
        `${base}.js`,
        `${base}.vue`,
        `${base}.mjs`,
        `${base}.cjs`,
        `${base}.json`,
        path.join(base, 'index.ts'),
        path.join(base, 'index.js'),
        path.join(base, 'index.vue'),
    ];

    for (const candidate of candidates) {
        if (await fileExists(candidate)) return candidate;
    }

    return base;
}

export class BuildPipeline {
    private driver: PluginDriver;
    private graph: ModuleGraph;
    /** Archivos cuyos imports ya están en el grafo (compilados o indexados) */
    private registrados = new Set<string>();

    constructor(plugins: Plugin[]) {
        this.driver = new PluginDriver(plugins);
        this.graph = new ModuleGraph();
    }

    getModuleGraph(): ModuleGraph {
        return this.graph;
    }

    /**
     * Registra en el grafo los imports de un archivo FUENTE sin compilarlo (al iniciar --watch el grafo
     * está vacío: sin esto el HMR en cascada y los assets importados solo se conocen tras recompilar).
     * No pisa lo que ya registró una compilación.
     */
    async indexFile(filePath: string): Promise<void> {
        if (this.registrados.has(filePath)) return;
        let code = await readFile(filePath, 'utf-8');
        let astType: 'js' | 'ts' =
            path.extname(filePath) === '.ts' ? 'ts' : 'js';
        if (filePath.endsWith('.vue')) {
            const { parse } = await import('vue/compiler-sfc');
            const { descriptor } = parse(code, { filename: filePath });
            const scripts = [descriptor.script, descriptor.scriptSetup].filter(
                s => s !== null,
            );
            code = scripts.map(s => s.content).join('\n');
            astType = scripts.some(s => s.lang === 'ts') ? 'ts' : 'js';
        }
        const ast = await parser(`${filePath}?index`, code, astType);
        const deps: string[] = [];
        for (const request of collectModuleRequests(ast, code)) {
            const dep = await resolveLocalImport(filePath, request);
            if (dep && (await fileExists(dep))) deps.push(dep);
        }
        // Una compilación terminada mientras se leía el archivo manda
        if (!this.registrados.has(filePath)) {
            this.registrados.add(filePath);
            this.graph.updateImports(filePath, deps);
        }
    }

    async hotUpdate(args: HotUpdateArgs): Promise<HotUpdateResult> {
        return this.driver.hotUpdate(args);
    }

    async compileFile(filePath: string): Promise<PipelineResult> {
        const resolved = await this.driver.resolve({
            path: filePath,
            kind: 'entry',
        });
        const entryPath = resolved.path || filePath;

        const loaded = await this.driver.load({ path: entryPath });
        const loadErrors = loaded.errors || [];
        if (!loaded.contents) {
            await this.driver.end(loadErrors);
            return {
                code: '',
                loader: guessLoader(entryPath),
                dependencies: [],
                errors: loadErrors,
                diagnostics: loaded.diagnostics,
            };
        }

        const transformResult: TransformResult = await this.driver.transform({
            path: entryPath,
            contents: loaded.contents,
            loader: loaded.loader || guessLoader(entryPath),
            meta: loaded.meta,
        });

        const transformErrors = transformResult.errors || [];
        const finalCode = transformResult.contents || '';
        const finalLoader =
            transformResult.loader || loaded.loader || guessLoader(entryPath);

        const diagnostics = (loaded.diagnostics || []).concat(
            transformResult.diagnostics || [],
        );
        const errors = loadErrors.concat(transformErrors);

        // Si ya hay errores de transformación, finalCode puede ser
        // vacío/inválido: evitar parsear/resolver dependencias sobre código
        // roto, que solo generaría errores secundarios confusos.
        if (transformErrors.length > 0) {
            await this.driver.end(errors);
            return {
                code: finalCode,
                loader: finalLoader,
                meta: transformResult.meta || loaded.meta,
                dependencies: [],
                errors,
                diagnostics,
            };
        }

        const ast = await parser(entryPath, finalCode, getAstType(finalLoader));
        const requests = collectModuleRequests(ast, finalCode);
        const resolvedDeps: string[] = [];
        for (const request of requests) {
            const resolvedDep = await resolveLocalImport(entryPath, request);
            if (!resolvedDep) continue;
            resolvedDeps.push(resolvedDep);
            // Import propio (relativo o bajo PATH_DIST) que no existe ni como fuente ni como salida
            // (`/public/vendor/…`). TypeScript no lo detecta: el shim `declare module '*.vue'` acepta
            // cualquier ruta y el 2307 se filtra. Una ruta absoluta fuera de PATH_DIST no es nuestra.
            const absoluta = request.startsWith('/');
            const propio =
                !absoluta || distToSource(request) !== path.normalize(request);
            const comoSalida = absoluta
                ? path.join(cwd(), request.split(/[?#]/)[0]!)
                : null;
            if (
                propio &&
                !(await fileExists(resolvedDep)) &&
                !(comoSalida && (await fileExists(comoSalida))) &&
                !(absoluta && (await existeEnRaizDeAlias(request)))
            ) {
                errors.push(
                    `imports: no existe el archivo importado '${request}' (se buscó ${path.relative(cwd(), resolvedDep)})`,
                );
            }
        }

        this.graph.updateImports(entryPath, resolvedDeps);
        this.registrados.add(entryPath);

        await this.driver.end(errors);

        return {
            code: finalCode,
            loader: finalLoader,
            meta: transformResult.meta || loaded.meta,
            dependencies: resolvedDeps,
            errors,
            diagnostics,
        };
    }
}
