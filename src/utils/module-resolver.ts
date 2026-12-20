// Opción con librería 'resolve' (npm install resolve)
import fs, { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { cwd, env } from 'node:process';

// import pkg from 'enhanced-resolve';
// import resolve from 'resolve';

import { logger } from '../servicios/logger';

import { EXCLUDED_MODULES } from './excluded-modules';

// ✨ OPTIMIZACIÓN CRÍTICA: Cache de package.json
interface PackageJsonCacheEntry {
    content: any;
    mtime: number;
}

class PackageJsonCache {
    private static instance: PackageJsonCache;
    private cache = new Map<string, PackageJsonCacheEntry>();
    private readonly MAX_CACHE_SIZE = 200;

    static getInstance(): PackageJsonCache {
        if (!PackageJsonCache.instance) {
            PackageJsonCache.instance = new PackageJsonCache();
        }
        return PackageJsonCache.instance;
    }

    get(packagePath: string): any | null {
        try {
            if (!fs.existsSync(packagePath)) {
                return null;
            }

            const stats = fs.statSync(packagePath);
            const cached = this.cache.get(packagePath);

            if (cached && cached.mtime === stats.mtimeMs) {
                return cached.content;
            }

            const content = JSON.parse(readFileSync(packagePath, 'utf-8'));

            if (this.cache.size >= this.MAX_CACHE_SIZE) {
                const firstKey = this.cache.keys().next().value;
                if (firstKey) {
                    this.cache.delete(firstKey);
                }
            }

            this.cache.set(packagePath, {
                content,
                mtime: stats.mtimeMs,
            });

            return content;
        } catch {
            return null;
        }
    }

    clear(): void {
        this.cache.clear();
    }
}

const packageJsonCache = PackageJsonCache.getInstance();

// function resolveESMWithLibrary(moduleName: string): string | null {
//     try {
//         // Resolver el módulo
//         const resolved = resolve.sync(moduleName, {
//             basedir: process.cwd(),
//             packageFilter: (pkg: any) => {
//                 // Priorizar campos ESM
//                 if (pkg.module) pkg.main = pkg.module;
//                 else if (pkg.exports?.['.']?.import)
//                     pkg.main = pkg.exports['.'].import;
//                 else if (pkg.exports?.import) pkg.main = pkg.exports.import;
//                 return pkg;
//             },
//         });
//         return resolved;
//     } catch (error) {
//         if (env.VERBOSE === 'true')
//             logger.error(
//                 `Error resolviendo ${moduleName}:`,
//                 error instanceof Error ? error.message : String(error),
//             );
//         return null;
//     }
// }

// Opción con 'enhanced-resolve' (webpack's resolver)
// npm install enhanced-resolve

// const { ResolverFactory } = pkg;

// const resolver = ResolverFactory.createResolver({
//     fileSystem: {
//         readFile,
//         readlink,
//         stat,
//         readdir,
//     },
//     conditionNames: ['import', 'module', 'default'], // Priorizar ESM
//     extensions: ['.mjs', '.js', '.json'],
//     mainFields: ['module', 'main'], // Priorizar campo 'module'
//     aliasFields: ['browser'],
// });

// function resolveESMEnhanced(moduleName: string): Promise<string | null> {
//     return new Promise((resolve, reject) => {
//         resolver.resolve({}, process.cwd(), moduleName, {}, (err, result) => {
//             if (err) reject(err);
//             else resolve(result as string);
//         });
//     });
// }

// Función para buscar la mejor versión ESM/browser optimizada de un archivo
function findOptimalESMVersion(
    moduleDir: string,
    entryPoint: string,
): string | null {
    const dir = dirname(entryPoint);
    const baseName = entryPoint.split('/').pop() || '';
    const nameWithoutExt = baseName.replace(/\.[^/.]+$/, '');

    // Directorio donde buscar
    const searchDir = join(moduleDir, dir);

    if (!fs.existsSync(searchDir)) {
        return entryPoint;
    }

    try {
        const files = fs.readdirSync(searchDir);

        // ✨ Patrones de prioridad dinámicos según modo producción
        const priorityPatterns =
            env.isPROD === 'true'
                ? [
                      // 🏭 MODO PRODUCCIÓN: Priorizar versiones optimizadas
                      // Máxima prioridad: ESM-Browser producción
                      `${nameWithoutExt}.esm-browser.prod.js`,
                      `${nameWithoutExt}.esm-browser.min.js`,
                      // ESM producción
                      `${nameWithoutExt}.esm.prod.js`,
                      `${nameWithoutExt}.esm.min.js`,
                      `${nameWithoutExt}.module.prod.js`,
                      `${nameWithoutExt}.module.min.js`,
                      // Browser producción
                      `${nameWithoutExt}.browser.prod.js`,
                      `${nameWithoutExt}.browser.min.js`,
                      `${nameWithoutExt}.web.prod.js`,
                      `${nameWithoutExt}.web.min.js`,
                      // Global/UMD producción
                      `${nameWithoutExt}.global.prod.js`,
                      `${nameWithoutExt}.global.min.js`,
                      `${nameWithoutExt}.umd.prod.js`,
                      `${nameWithoutExt}.umd.min.js`,
                      `${nameWithoutExt}.min.js`,
                      // Fallback a versiones de desarrollo si no hay producción
                      `${nameWithoutExt}.esm-browser.js`,
                      `${nameWithoutExt}.esm.js`,
                      `${nameWithoutExt}.module.js`,
                      `${nameWithoutExt}.browser.js`,
                      `${nameWithoutExt}.web.js`,
                      `${nameWithoutExt}.umd.js`,
                      `${nameWithoutExt}.global.js`,
                      // Último recurso: versiones runtime
                      `${nameWithoutExt}.runtime.esm-browser.prod.js`,
                      `${nameWithoutExt}.runtime.esm-browser.min.js`,
                      `${nameWithoutExt}.runtime.esm-browser.js`,
                  ]
                : [
                      // 🔧 MODO DESARROLLO: Priorizar versiones sin minificar
                      // Máxima prioridad: ESM-Browser desarrollo
                      `${nameWithoutExt}.esm-browser.js`,
                      // ESM puro sin minificar
                      `${nameWithoutExt}.esm.all.js`,
                      `${nameWithoutExt}.esm.js`,
                      `${nameWithoutExt}.module.js`,
                      // Browser puro sin minificar
                      `${nameWithoutExt}.browser.js`,
                      `${nameWithoutExt}.web.js`,
                      // UMD sin minificar
                      `${nameWithoutExt}.umd.js`,
                      `${nameWithoutExt}.global.js`,
                      // Fallback a versiones minificadas
                      `${nameWithoutExt}.esm-browser.prod.js`,
                      `${nameWithoutExt}.esm-browser.min.js`,
                      `${nameWithoutExt}.esm.prod.js`,
                      `${nameWithoutExt}.esm.min.js`,
                      `${nameWithoutExt}.module.min.js`,
                      `${nameWithoutExt}.browser.prod.js`,
                      `${nameWithoutExt}.browser.min.js`,
                      `${nameWithoutExt}.web.min.js`,
                      `${nameWithoutExt}.umd.min.js`,
                      `${nameWithoutExt}.global.min.js`,
                      `${nameWithoutExt}.min.js`,
                      // Último recurso: versiones runtime
                      `${nameWithoutExt}.runtime.esm-browser.js`,
                      `${nameWithoutExt}.runtime.esm-browser.min.js`,
                      `${nameWithoutExt}.runtime.esm-browser.prod.js`,
                  ];

        // Buscar archivos que coincidan exactamente con los patrones
        for (const pattern of priorityPatterns) {
            if (files.includes(pattern)) {
                const optimizedPath = join(dir, pattern).replace(/\\/g, '/');
                if (env.VERBOSE === 'true') {
                    logger.info(
                        `📦 Versión optimizada encontrada (${env.isPROD === 'true' ? 'PROD' : 'DEV'}): ${optimizedPath}`,
                    );
                }
                return optimizedPath;
            }
        }

        // ✨ OPTIMIZACIÓN CRÍTICA: Clasificar archivos en un solo loop
        const fileGroups = {
            esmBrowserProd: [] as string[],
            esmBrowserMin: [] as string[],
            esmBrowserDev: [] as string[],
            esmProd: [] as string[],
            esmMin: [] as string[],
            esmDev: [] as string[],
            browserMin: [] as string[],
            runtimeDev: [] as string[],
            runtime: [] as string[],
            other: [] as string[],
        };

        for (const file of files) {
            if (!file.endsWith('.js') && !file.endsWith('.mjs')) continue;

            const lowerFile = file.toLowerCase();
            const hasEsmBrowser = lowerFile.includes('.esm-browser.');
            const hasEsm =
                lowerFile.includes('.esm.') || lowerFile.includes('.module.');
            const hasBrowser =
                lowerFile.includes('.browser.') || lowerFile.includes('.web.');
            const hasRuntime = lowerFile.includes('.runtime.');
            const isProd = lowerFile.includes('.prod.');
            const isMin = lowerFile.includes('.min.');

            if (hasEsmBrowser && !hasRuntime) {
                if (isProd) fileGroups.esmBrowserProd.push(file);
                else if (isMin) fileGroups.esmBrowserMin.push(file);
                else fileGroups.esmBrowserDev.push(file);
            } else if (hasEsm && !hasRuntime) {
                if (isProd) fileGroups.esmProd.push(file);
                else if (isMin) fileGroups.esmMin.push(file);
                else fileGroups.esmDev.push(file);
            } else if (hasBrowser && isMin) {
                fileGroups.browserMin.push(file);
            } else if (hasRuntime && hasEsmBrowser) {
                if (!isProd && !isMin) fileGroups.runtimeDev.push(file);
                else fileGroups.runtime.push(file);
            } else if (hasEsm || hasBrowser) {
                fileGroups.other.push(file);
            }
        }

        // Seleccionar archivo según prioridad y modo
        const isProd = env.isPROD === 'true';

        // Prioridad 1: ESM-Browser
        if (isProd) {
            if (fileGroups.esmBrowserProd[0]) {
                const optimizedPath = join(
                    dir,
                    fileGroups.esmBrowserProd[0],
                ).replace(/\\/g, '/');
                if (env.VERBOSE === 'true')
                    logger.info(
                        `🏭 Versión ESM-Browser producción encontrada: ${optimizedPath}`,
                    );
                return optimizedPath;
            }
            if (fileGroups.esmBrowserMin[0]) {
                const optimizedPath = join(
                    dir,
                    fileGroups.esmBrowserMin[0],
                ).replace(/\\/g, '/');
                if (env.VERBOSE === 'true')
                    logger.info(
                        `🗜️ Versión ESM-Browser minificada encontrada: ${optimizedPath}`,
                    );
                return optimizedPath;
            }
        }

        if (fileGroups.esmBrowserDev[0]) {
            const optimizedPath = join(
                dir,
                fileGroups.esmBrowserDev[0],
            ).replace(/\\/g, '/');
            if (env.VERBOSE === 'true')
                logger.info(
                    `🔧 Versión ESM-Browser desarrollo encontrada: ${optimizedPath}`,
                );
            return optimizedPath;
        }

        // Prioridad 2: ESM puro
        if (isProd) {
            if (fileGroups.esmProd[0]) {
                const optimizedPath = join(dir, fileGroups.esmProd[0]).replace(
                    /\\/g,
                    '/',
                );
                if (env.VERBOSE === 'true')
                    logger.info(
                        `Versión ESM producción encontrada: ${optimizedPath}`,
                    );
                return optimizedPath;
            }
            if (fileGroups.esmMin[0]) {
                const optimizedPath = join(dir, fileGroups.esmMin[0]).replace(
                    /\\/g,
                    '/',
                );
                if (env.VERBOSE === 'true')
                    logger.info(
                        `Versión ESM minificada encontrada: ${optimizedPath}`,
                    );
                return optimizedPath;
            }
        }

        if (fileGroups.esmDev[0]) {
            const optimizedPath = join(dir, fileGroups.esmDev[0]).replace(
                /\\/g,
                '/',
            );
            if (env.VERBOSE === 'true')
                logger.info(`Versión ESM encontrada: ${optimizedPath}`);
            return optimizedPath;
        }

        // Prioridad 3: Browser minificado
        if (fileGroups.browserMin[0]) {
            const optimizedPath = join(dir, fileGroups.browserMin[0]).replace(
                /\\/g,
                '/',
            );
            if (env.VERBOSE === 'true')
                logger.info(
                    `Versión browser minificada encontrada: ${optimizedPath}`,
                );
            return optimizedPath;
        }

        // Prioridad 4: Runtime
        if (fileGroups.runtimeDev[0]) {
            const optimizedPath = join(dir, fileGroups.runtimeDev[0]).replace(
                /\\/g,
                '/',
            );
            if (env.VERBOSE === 'true')
                logger.info(
                    `Versión Runtime ESM-Browser dev encontrada: ${optimizedPath}`,
                );
            return optimizedPath;
        }
        if (fileGroups.runtime[0]) {
            const optimizedPath = join(dir, fileGroups.runtime[0]).replace(
                /\\/g,
                '/',
            );
            if (env.VERBOSE === 'true')
                logger.info(
                    `Versión Runtime ESM-Browser encontrada: ${optimizedPath}`,
                );
            return optimizedPath;
        }

        // Fallback: otros archivos browser/esm
        if (fileGroups.other[0]) {
            const optimizedPath = join(dir, fileGroups.other[0]).replace(
                /\\/g,
                '/',
            );
            if (env.VERBOSE === 'true')
                logger.info(`Versión browser encontrada: ${optimizedPath}`);
            return optimizedPath;
        }
    } catch (error) {
        if (env.VERBOSE === 'true') {
            logger.warn(
                `No se pudo leer directorio ${searchDir}:`,
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    return entryPoint; // Fallback al entry point original
}

/**
 * Build de `vue` con runtime Vapor + VDOM (`createVaporApp`, `vaporInteropPlugin`,
 * `defineVaporComponent`, helpers de template). Solo existe en Vue >= 3.6.
 */
export function resolveVaporVueBuild(
    nodeModulesDir = join(cwd(), 'node_modules'),
): string | null {
    const dist = join(nodeModulesDir, 'vue', 'dist');
    const file =
        env.isPROD === 'true'
            ? 'vue.runtime-with-vapor.esm-browser.prod.js'
            : 'vue.runtime-with-vapor.esm-browser.js';
    const full = join(dist, file);
    return fs.existsSync(full) ? full : null;
}

// Función mejorada para detectar automáticamente entry points browser-compatible
function simpleESMResolver(
    moduleName: string,
    nodeModulesDir = join(cwd(), 'node_modules'),
): string | null {
    try {
        // En modo Vapor todo el proyecto debe compartir el build with-vapor
        // (incluye VDOM y Vapor): si no, los imports de helpers Vapor fallan.
        if (moduleName === 'vue' && env.VAPOR === 'true') {
            const vaporBuild = resolveVaporVueBuild(nodeModulesDir);
            if (vaporBuild) return vaporBuild;
            logger.warn(
                '⚠️ Vapor está activo pero no se encontró vue/dist/vue.runtime-with-vapor.esm-browser(.prod).js. Instala vue >= 3.6 en el proyecto.',
            );
        }
        const nodeModulesPath = join(nodeModulesDir, moduleName);
        let packagePath: string;

        try {
            packagePath = join(nodeModulesPath, 'package.json');
            if (!fs.existsSync(packagePath)) {
                throw new Error(
                    `No se encontró package.json para ${moduleName}`,
                );
            }
        } catch {
            return null;
        }

        const packageJson = packageJsonCache.get(packagePath);
        if (!packageJson) return null;

        const moduleDir = dirname(packagePath);
        const isESM = packageJson.type === 'module'; // Determinar el entry point ESM/Browser optimizado
        let entryPoint: string | null = null;

        // 1. Prioridad máxima: campo module para ESM
        if (packageJson.module) {
            entryPoint = packageJson.module;
        }

        // 2. Revisar exports field con prioridad ESM
        else if (packageJson.exports) {
            if (typeof packageJson.exports === 'string') {
                entryPoint = packageJson.exports;
            } else if (packageJson.exports['.']) {
                const dotExport = packageJson.exports['.'];
                if (typeof dotExport === 'string') {
                    entryPoint = dotExport;
                } else if (typeof dotExport === 'object') {
                    entryPoint = resolveExportValue(dotExport);
                }
            }
        }

        // 3. Revisar browser field específico
        else if (packageJson.browser) {
            if (typeof packageJson.browser === 'string') {
                entryPoint = packageJson.browser;
            } else if (typeof packageJson.browser === 'object') {
                // Si browser es un objeto de mapeo, buscar la entrada principal
                entryPoint =
                    packageJson.browser['.'] ||
                    packageJson.browser[packageJson.main];
            }
        }

        // 4. Fallback a main field
        else if (packageJson.main) {
            entryPoint = packageJson.main;
        }

        // 5. Fallback por defecto según el tipo de módulo
        if (!entryPoint) {
            entryPoint = isESM ? 'index.js' : 'index.cjs';
        }

        // Asegurarse de que el entry point es una cadena
        if (typeof entryPoint !== 'string') {
            if (env.VERBOSE === 'true')
                logger.warn(
                    `Entry point no es string para ${moduleName}:`,
                    entryPoint,
                );
            entryPoint = isESM ? 'index.js' : 'index.cjs';
        } // Resolver la ruta final
        let finalPath = join(moduleDir, entryPoint);

        // Buscar una versión ESM/browser optimizada (garantizar que entryPoint es string)
        const optimizedEntry = findOptimalESMVersion(moduleDir, entryPoint!);
        if (optimizedEntry && optimizedEntry !== entryPoint) {
            finalPath = join(moduleDir, optimizedEntry);
        }

        // Si es ESM, verificar si hay imports privados que necesiten ser resueltos
        if (isESM && packageJson.imports) {
            const importMap = new Map();
            for (const [key, value] of Object.entries(packageJson.imports)) {
                if (typeof value === 'string') {
                    importMap.set(key, join(moduleDir, value));
                } else if (typeof value === 'object' && value !== null) {
                    // Priorizar la versión browser
                    const valueObj = value as {
                        browser?: string;
                        default?: string;
                        node?: string;
                    };
                    const browserPath =
                        valueObj.browser || valueObj.default || valueObj.node;
                    if (browserPath) {
                        importMap.set(key, join(moduleDir, browserPath));
                    }
                }
            }

            // Si el archivo existe, leer su contenido y verificar imports privados
            if (fs.existsSync(finalPath)) {
                const content = readFileSync(finalPath, 'utf-8');
                const privateImports = Array.from(
                    content.matchAll(/from\s+['"]([#@][^'"]+)['"]/g),
                );
                if (privateImports.length > 0) {
                    if (env.VERBOSE === 'true')
                        logger.info(
                            `Módulo ${moduleName} usa imports privados:`,
                            (privateImports as RegExpMatchArray[]).map(
                                m => m[1],
                            ),
                        );
                    // Si usa imports privados, asegurarnos de que estén disponibles
                    for (const match of privateImports as RegExpMatchArray[]) {
                        const [, importPath] = match;
                        if (!importMap.has(importPath)) {
                            if (env.VERBOSE === 'true')
                                logger.warn(
                                    `Import privado no resuelto: ${importPath} en ${moduleName}`,
                                );
                        }
                    }
                }
            }
        }

        // Verificar que el archivo existe
        if (!fs.existsSync(finalPath)) {
            // Intentar alternativas comunes
            const alternatives = [
                entryPoint,
                entryPoint.replace('.js', '.mjs'),
                entryPoint.replace('.mjs', '.js'),
                entryPoint.replace('.js', '.cjs'),
                'index.mjs',
                'index.js',
                'index.cjs',
            ];

            for (const alt of alternatives) {
                const altPath = join(moduleDir, alt);
                if (fs.existsSync(altPath)) {
                    finalPath = altPath;
                    break;
                }
            }
        }

        return finalPath;
    } catch (error) {
        if (env.VERBOSE === 'true')
            logger.error(
                `Error resolviendo ${moduleName}: ${error instanceof Error ? error.message : String(error)}`,
            );
        return null;
    }
}

// Función utilitaria para obtener rutas absolutas desde la raíz del proyecto
function getNodeModulesRelativePath(
    fullPath: string | null,
    _fromFile?: string,
): string | null {
    if (!fullPath) return null;

    const idx = fullPath.indexOf('node_modules');
    if (idx !== -1) {
        // Extraer solo la parte desde node_modules en adelante
        const relativePath = fullPath.substring(idx).replace(/\\/g, '/');

        // Devolver ruta absoluta desde la raíz del proyecto (sin ../)
        // Esto permite que los archivos compilados accedan directamente a node_modules
        return '/' + relativePath;
    }

    // Para rutas que no están en node_modules, convertir a ruta absoluta desde la raíz
    let rel = relative(cwd(), fullPath).replace(/\\/g, '/');
    if (!rel) rel = '.';

    // Convertir a ruta absoluta desde la raíz
    if (!rel.startsWith('/')) {
        rel = '/' + rel;
    }

    return rel;
}

/**
 * Parses a module specifier into packageName and subPath.
 * Handles scoped packages correctly.
 * Examples:
 *   '@vueuse/core'      → { packageName: '@vueuse/core', subPath: '' }
 *   '@vueuse/core/sub'  → { packageName: '@vueuse/core', subPath: 'sub' }
 *   'vue/dist/x'        → { packageName: 'vue', subPath: 'dist/x' }
 *   'vue'               → { packageName: 'vue', subPath: '' }
 */
export function parseModuleSpecifier(moduleName: string): {
    packageName: string;
    subPath: string;
} {
    if (moduleName.startsWith('@')) {
        const parts = moduleName.split('/');
        if (parts.length < 2 || !parts[1]) {
            return { packageName: moduleName, subPath: '' };
        }
        const packageName = `${parts[0]}/${parts[1]}`;
        const subPath = parts.slice(2).join('/');
        return { packageName, subPath };
    } else {
        const slashIdx = moduleName.indexOf('/');
        if (slashIdx === -1) {
            return { packageName: moduleName, subPath: '' };
        }
        return {
            packageName: moduleName.slice(0, slashIdx),
            subPath: moduleName.slice(slashIdx + 1),
        };
    }
}

/**
 * Recursively resolves a conditional export value.
 * Priority: import > browser > module > default
 * Handles nested objects up to a depth limit.
 */
export function resolveExportValue(
    exportVal: unknown,
    depth = 0,
): string | null {
    if (depth > 5) return null;
    if (typeof exportVal === 'string') return exportVal;
    if (typeof exportVal === 'object' && exportVal !== null) {
        const obj = exportVal as Record<string, unknown>;
        for (const key of [
            'import',
            'browser',
            'module',
            'default',
            'require',
        ]) {
            if (obj[key] !== undefined) {
                const resolved = resolveExportValue(obj[key], depth + 1);
                if (resolved) return resolved;
            }
        }
    }
    return null;
}

export function getModulePath(
    moduleName: string,
    fromFile?: string,
): string | null {
    // Verificar si el módulo está en la lista de excluidos
    if (EXCLUDED_MODULES.has(moduleName)) {
        return null; // Retornar null para mantener la importación original
    }

    return getNodeModulesRelativePath(simpleESMResolver(moduleName), fromFile);
}

// Nueva función para resolver subpaths de módulos (ej: 'yargs/helpers')
export function getModuleSubPath(
    moduleName: string,
    fromFile?: string,
    nodeModulesDir = join(cwd(), 'node_modules'),
): string | null {
    // Verificar si el módulo está en la lista de excluidos
    if (EXCLUDED_MODULES.has(moduleName)) {
        return null; // Retornar null para mantener la importación original
    }

    // Usar parseModuleSpecifier para manejar correctamente paquetes con scope
    const { packageName, subPath } = parseModuleSpecifier(moduleName);

    // Si no hay subPath, delegar al resolver normal
    if (!subPath) {
        return EXCLUDED_MODULES.has(moduleName)
            ? null
            : getNodeModulesRelativePath(
                  simpleESMResolver(moduleName, nodeModulesDir),
                  fromFile,
              );
    }

    // Es un subpath: resolver con el packageName correcto
    if (moduleName.includes('/')) {
        try {
            const nodeModulesPath = join(nodeModulesDir, packageName);
            const packagePath = join(nodeModulesPath, 'package.json');

            if (!fs.existsSync(packagePath)) {
                return null;
            }

            const packageJson = packageJsonCache.get(packagePath);
            if (!packageJson) return null;

            const moduleDir = dirname(packagePath);

            // Revisar exports field para subpaths
            if (
                packageJson.exports &&
                typeof packageJson.exports === 'object'
            ) {
                const exportKey = `./${subPath}`;
                const exportPath = packageJson.exports[exportKey];

                if (exportPath) {
                    const resolved = resolveExportValue(exportPath);
                    if (resolved) {
                        return getNodeModulesRelativePath(
                            join(moduleDir, resolved),
                            fromFile,
                        );
                    }
                }
            }

            // Fallback: intentar resolver directamente el subpath
            const directPath = join(moduleDir, subPath);
            if (fs.existsSync(directPath)) {
                return getNodeModulesRelativePath(directPath, fromFile);
            }

            // Intentar con extensiones comunes
            const extensions = ['.mjs', '.js', '.cjs'];
            for (const ext of extensions) {
                const pathWithExt = directPath + ext;
                if (fs.existsSync(pathWithExt)) {
                    return getNodeModulesRelativePath(pathWithExt, fromFile);
                }
            }
        } catch (error) {
            if (env.VERBOSE === 'true')
                logger.error(
                    `Error resolviendo subpath ${moduleName}:`,
                    error instanceof Error ? error.message : String(error),
                );
        }
    }

    // Si no es un subpath, usar el resolver normal
    return getModulePath(moduleName, fromFile);
}

/**
 * Resuelve un import por nombre desde el archivo que lo hace, como Node: subiendo desde su ruta REAL hasta un
 * `node_modules/<paquete>`. Con pnpm las dependencias de un paquete (vue-router → nostics) solo están junto a él
 * en `.pnpm/<paquete>@<versión>/node_modules/`, no en la raíz: desde la raíz del proyecto no se encuentran.
 * Devuelve la ruta web (`/node_modules/.pnpm/…`) o null.
 */
export function resolveBareFrom(
    moduleName: string,
    importer: string,
): string | null {
    if (EXCLUDED_MODULES.has(moduleName)) return null;
    const { packageName } = parseModuleSpecifier(moduleName);
    let dir: string;
    try {
        dir = dirname(realpathSync(importer));
    } catch {
        return null;
    }
    for (;;) {
        const nodeModulesDir = join(dir, 'node_modules');
        if (fs.existsSync(join(nodeModulesDir, packageName, 'package.json'))) {
            return getModuleSubPath(moduleName, undefined, nodeModulesDir);
        }
        const parent = dirname(dir);
        if (parent === dir) return null;
        dir = parent;
    }
}
