import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import * as process from 'node:process';
import { cwd, env } from 'node:process';
import { pathToFileURL } from 'node:url';

import { logger } from './logger';

export type typeLinter = {
    name: string;
    bin: string;
    configFile: string;
    fix?: boolean;
    paths?: string[];
};

export type BundlerEntry = {
    name: string;
    fileInput: string;
    fileOutput: string;
};

export type ViteStyleAlias =
    | Record<string, string | string[]>
    | Array<{ find: string; replacement: string }>
    | undefined;

export type ViteStyleConfig = {
    root?: string;
    build?: {
        outDir?: string;
        bundlers?: BundlerEntry[] | false;
        /** `?v=<id>` en los imports del proyecto en cada `--all` (rompe caché del navegador/CDN). */
        importVersion?: boolean;
    };
    resolve?: {
        alias?: ViteStyleAlias;
    };
    server?: {
        proxyUrl?: string;
        assetsOmit?: boolean;
        watch?: {
            additional?: string[];
        };
    };
    watch?: {
        additional?: string[];
    };
    plugins?: unknown[];
    tsconfig?: string;
    tailwindConfig?: typeConfig['tailwindConfig'];
    linter?: typeConfig['linter'];
    typeCheckOptions?: typeConfig['typeCheckOptions'];
    hmr?: boolean;
    hmrExclude?: string[];
    define?: Record<string, string>;
    vendor?: boolean;
    vapor?: boolean;
};

export type typeConfig = {
    tsconfig?: string;
    compilerOptions: {
        sourceRoot?: string;
        outDir?: string;
        pathsAlias: Record<string, string[]>;
    };
    plugins?: unknown[];
    proxyConfig?: {
        proxyUrl?: string;
        assetsOmit?: boolean;
    };
    aditionalWatch?: string[];
    tailwindConfig?:
        | {
              bin: string;
              input: string;
              output: string;
          }
        | false;
    linter?: typeLinter[] | false;
    bundlers?: BundlerEntry[] | false;
    checkIntegrity?: boolean; // Flag de validación de integridad
    typeCheckOptions?: {
        maxWorkers?: number; // Número máximo de workers para type checking (default: 2)
    };
    hmr?: boolean;
    hmrExclude?: string[];
    define?: Record<string, string>;
    vendor?: boolean;
    vapor?: boolean;
    /** `?v=<id>` en los imports del proyecto en cada `--all` (rompe caché del navegador/CDN). */
    importVersion?: boolean;
};

/**
 * Validación de rutas y comandos del config.
 *
 * El config es código del propio usuario (se carga con import()) y los
 * linters se lanzan con execFile sin shell, así que esto no es una frontera de
 * seguridad: solo atrapa valores corruptos. `..`, rutas absolutas y binarios
 * del PATH (`/usr/local/bin/oxlint`) son legítimos (monorepos, etc.).
 */
const MAX_CONFIG_SIZE = 1024 * 1024; // 1MB max config size
// Letras y dígitos Unicode: rutas como `proyecto-ñ/` o `código/` son legítimas.
// Excluye metacaracteres de shell (; & | ` $), comillas y caracteres de control.
const ALLOWED_PATH_CHARS = /^[\p{L}\p{N}.\-_/\\:@ ()[\]+~#,]+$/u;

export function validatePath(pathStr: string): boolean {
    if (!pathStr || typeof pathStr !== 'string') {
        return false;
    }

    if (!ALLOWED_PATH_CHARS.test(pathStr)) {
        logger.error(`Caracteres no permitidos en la ruta: ${pathStr}`);
        return false;
    }

    return true;
}

export function validateCommand(command: string): boolean {
    if (!command || typeof command !== 'string') {
        return false;
    }

    if (!ALLOWED_PATH_CHARS.test(command)) {
        logger.error(`Caracteres no permitidos en el comando: ${command}`);
        return false;
    }

    return true;
}

export function validateBundlers(bundlers: any): bundlers is BundlerEntry[] {
    if (!Array.isArray(bundlers)) {
        logger.error('bundlers debe ser un array');
        return false;
    }

    for (const entry of bundlers) {
        if (!entry || typeof entry !== 'object') {
            logger.error('Cada entrada de bundler debe ser un objeto');
            return false;
        }

        if (!entry.name || typeof entry.name !== 'string') {
            logger.error('Cada entrada de bundler debe tener un nombre válido');
            return false;
        }

        if (!entry.fileInput || typeof entry.fileInput !== 'string') {
            logger.error(
                'Cada entrada de bundler debe tener un fileInput válido',
            );
            return false;
        }

        if (!validatePath(entry.fileInput)) {
            logger.error(`Ruta de entrada no válida: ${entry.fileInput}`);
            return false;
        }

        if (!entry.fileOutput || typeof entry.fileOutput !== 'string') {
            logger.error(
                'Cada entrada de bundler debe tener un fileOutput válido',
            );
            return false;
        }

        if (!validatePath(entry.fileOutput)) {
            logger.error(`Ruta de salida no válida: ${entry.fileOutput}`);
            return false;
        }
    }

    return true;
}

export function validateConfigStructure(config: any): config is typeConfig {
    if (!config || typeof config !== 'object') {
        logger.error('La configuración debe ser un objeto');
        return false;
    }

    if (!config.compilerOptions || typeof config.compilerOptions !== 'object') {
        logger.error('compilerOptions es requerido y debe ser un objeto');
        return false;
    }

    if (
        !config.compilerOptions.pathsAlias ||
        typeof config.compilerOptions.pathsAlias !== 'object'
    ) {
        logger.error('pathsAlias es requerido y debe ser un objeto');
        return false;
    }

    // Validar pathsAlias
    for (const [key, value] of Object.entries(
        config.compilerOptions.pathsAlias,
    )) {
        if (!Array.isArray(value)) {
            logger.error(`pathsAlias["${key}"] debe ser un array`);
            return false;
        }

        for (const p of value) {
            if (typeof p !== 'string') {
                logger.error(
                    `Todas las rutas en pathsAlias["${key}"] deben ser strings`,
                );
                return false;
            }

            if (!validatePath(p.replace('/*', ''))) {
                logger.error(`Ruta no válida en pathsAlias["${key}"]: ${p}`);
                return false;
            }
        }
    }

    // Validar sourceRoot si existe
    if (
        config.compilerOptions.sourceRoot &&
        !validatePath(config.compilerOptions.sourceRoot)
    ) {
        return false;
    }

    // Validar outDir si existe
    if (
        config.compilerOptions.outDir &&
        !validatePath(config.compilerOptions.outDir)
    ) {
        return false;
    }

    // Validar linter si existe
    if (config.linter && config.linter !== false) {
        if (!Array.isArray(config.linter)) {
            logger.error('linter debe ser un array o false');
            return false;
        }

        for (const linter of config.linter) {
            if (!validateLinter(linter)) {
                return false;
            }
        }
    }

    // Validar hmr si existe
    if (config.hmr !== undefined && typeof config.hmr !== 'boolean') {
        logger.error('hmr debe ser un booleano');
        return false;
    }

    // Validar hmrExclude si existe
    if (config.hmrExclude !== undefined) {
        if (!Array.isArray(config.hmrExclude)) {
            logger.error('hmrExclude debe ser un array');
            return false;
        }
        for (const pattern of config.hmrExclude) {
            if (typeof pattern !== 'string') {
                logger.error('Cada patrón en hmrExclude debe ser un string');
                return false;
            }
        }
    }

    return true;
}

export function validateLinter(linter: any): linter is typeLinter {
    if (!linter || typeof linter !== 'object') {
        logger.error('Cada linter debe ser un objeto');
        return false;
    }

    if (!linter.name || typeof linter.name !== 'string') {
        logger.error('Linter debe tener un nombre válido');
        return false;
    }

    if (!linter.bin || typeof linter.bin !== 'string') {
        logger.error('Linter debe tener un bin válido');
        return false;
    }

    if (!validateCommand(linter.bin)) {
        return false;
    }

    if (!linter.configFile || typeof linter.configFile !== 'string') {
        logger.error('Linter debe tener un configFile válido');
        return false;
    }

    if (!validatePath(linter.configFile)) {
        return false;
    }

    if (linter.paths && !Array.isArray(linter.paths)) {
        logger.error('linter.paths debe ser un array');
        return false;
    }

    if (linter.paths) {
        for (const p of linter.paths) {
            if (typeof p !== 'string' || !validatePath(p)) {
                logger.error(`Ruta de linter no válida: ${p}`);
                return false;
            }
        }
    }
    if (linter.fix !== undefined && typeof linter.fix !== 'boolean') {
        logger.error('Linter fix debe ser un booleano');
        return false;
    }
    return true;
}

export function validateConfigSize(config: any): boolean {
    try {
        const configString = JSON.stringify(config);
        if (configString.length > MAX_CONFIG_SIZE) {
            logger.error(
                `Configuración demasiado grande: ${configString.length} bytes`,
            );
            return false;
        }
        return true;
    } catch (error) {
        logger.error(
            'Error al serializar configuración (posible referencia circular):',
            error,
        );
        return false;
    }
}

/**
 * Limpia y normaliza una ruta eliminando barras finales
 */
function cleanPath(path: string): string {
    if (!path || typeof path !== 'string') {
        return '';
    }
    return path.endsWith('/') || path.endsWith('\\') ? path.slice(0, -1) : path;
}

/**
 * Serializa de forma segura un objeto a JSON
 */
function safeJsonStringify(obj: any, fallback: string = 'false'): string {
    try {
        if (obj === null || obj === undefined) {
            return fallback;
        }
        return JSON.stringify(obj);
    } catch (error) {
        logger.warn(
            'Error al serializar objeto, usando valor por defecto:',
            error,
        );
        return fallback;
    }
}

function normalizeAliasKey(key: string): string {
    if (key.includes('*')) return key;
    if (key.endsWith('/')) return `${key}*`;
    return `${key}/*`;
}

function normalizeAliasValue(value: string): string {
    if (value.includes('*')) return value;
    if (value.endsWith('/')) return `${value}*`;
    return `${value}/*`;
}

function normalizeAlias(alias: ViteStyleAlias): Record<string, string[]> {
    if (!alias) return {};

    const result: Record<string, string[]> = {};

    if (Array.isArray(alias)) {
        for (const entry of alias) {
            if (!entry || typeof entry.find !== 'string') continue;
            if (typeof entry.replacement !== 'string') continue;
            const key = normalizeAliasKey(entry.find);
            const value = normalizeAliasValue(entry.replacement);
            result[key] = [value];
        }
        return result;
    }

    for (const [key, value] of Object.entries(alias)) {
        const normalizedKey = normalizeAliasKey(key);
        if (Array.isArray(value)) {
            result[normalizedKey] = value
                .filter(v => typeof v === 'string')
                .map(v => normalizeAliasValue(v));
        } else if (typeof value === 'string') {
            result[normalizedKey] = [normalizeAliasValue(value)];
        }
    }

    return result;
}

function normalizeConfig(input: any): typeConfig {
    if (input?.compilerOptions) {
        return input as typeConfig;
    }

    const viteConfig = input as ViteStyleConfig;
    const aliases = normalizeAlias(viteConfig?.resolve?.alias);

    return {
        tsconfig: viteConfig?.tsconfig,
        compilerOptions: {
            sourceRoot: viteConfig?.root || './src',
            outDir: viteConfig?.build?.outDir || './dist',
            pathsAlias: aliases,
        },
        plugins: viteConfig?.plugins,
        proxyConfig: {
            proxyUrl: viteConfig?.server?.proxyUrl || '',
            assetsOmit: viteConfig?.server?.assetsOmit ?? false,
        },
        aditionalWatch:
            viteConfig?.watch?.additional ||
            viteConfig?.server?.watch?.additional ||
            [],
        tailwindConfig: viteConfig?.tailwindConfig,
        linter: viteConfig?.linter,
        bundlers: viteConfig?.build?.bundlers,
        typeCheckOptions: viteConfig?.typeCheckOptions,
        hmr: viteConfig?.hmr,
        hmrExclude: viteConfig?.hmrExclude,
        define: viteConfig?.define,
        vendor: viteConfig?.vendor,
        vapor: viteConfig?.vapor,
        importVersion: viteConfig?.build?.importVersion,
    };
}

/**
 * Atributo `vapor` suelto en `<script ...>` / `<template ...>` de un SFC.
 * Exige espacio antes y fin de atributo después para no confundir
 * `v-if="vapor"`, `#vapor` o `vaporMode` con el atributo.
 */
export const VAPOR_TAG_RE = /<(?:script|template)\b[^>]*\svapor(?=[\s/>=])/i;

/**
 * Recorre `sourceRoot` buscando algún `.vue` con el atributo `vapor`.
 * Best-effort: si el directorio no se puede leer devuelve `false`.
 */
export function projectUsesVapor(sourceRoot: string): boolean {
    try {
        const root = resolve(cwd(), sourceRoot);
        if (!existsSync(root)) return false;
        const stack = [root];
        while (stack.length) {
            const dir = stack.pop()!;
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                if (
                    entry.name === 'node_modules' ||
                    entry.name.startsWith('.')
                ) {
                    continue;
                }
                const full = join(dir, entry.name);
                if (entry.isDirectory()) {
                    stack.push(full);
                } else if (
                    entry.isFile() &&
                    entry.name.endsWith('.vue') &&
                    VAPOR_TAG_RE.test(readFileSync(full, 'utf-8'))
                ) {
                    return true;
                }
            }
        }
    } catch {
        // Escaneo best-effort: sin permisos o ruta inexistente
    }
    return false;
}

let loadedConfig: typeConfig | null = null;

export function getLoadedConfig(): typeConfig | null {
    return loadedConfig;
}

/**
 * Wrapper para el import dinámico que permite mejor testing
 */
export async function dynamicImport(url: string): Promise<any> {
    return import(url);
}

/**
 * Timeout wrapper para promises
 */
export function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    errorMessage: string,
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(errorMessage)), timeoutMs);
    });
    return Promise.race([promise, timeoutPromise]).finally(() =>
        clearTimeout(timer),
    );
}

/**
 * Lee y valida el archivo de configuración de forma segura
 */
export async function readConfig(): Promise<boolean> {
    try {
        // Validar variable de entorno
        if (!env.PATH_CONFIG_FILE) {
            throw new Error(
                'La variable de entorno PATH_CONFIG_FILE no está definida.',
            );
        }

        // Validar la ruta del archivo de configuración
        if (!validatePath(env.PATH_CONFIG_FILE)) {
            throw new Error(
                `Ruta de configuración no válida: ${env.PATH_CONFIG_FILE}`,
            );
        }

        // Convertir la ruta del archivo a una URL file://
        const configFileUrl = pathToFileURL(env.PATH_CONFIG_FILE).href;

        // Importar con timeout para prevenir ataques DoS
        const importPromise = dynamicImport(configFileUrl);
        const data = await withTimeout(
            importPromise,
            10000,
            'Timeout al cargar configuración',
        );

        if (!data) {
            throw new Error('No se pudo leer el archivo de configuración.');
        }

        const rawConfig = data.default || data;
        const tsConfig = normalizeConfig(rawConfig);

        // Validar tamaño de configuración
        if (!validateConfigSize(tsConfig)) {
            throw new Error(
                'Configuración demasiado grande o contiene referencias circulares.',
            );
        }

        // Validar estructura de configuración
        if (!validateConfigStructure(tsConfig)) {
            throw new Error(
                'El archivo de configuración no tiene una estructura válida.',
            );
        }

        // Procesar pathsAlias de forma segura
        const pathAlias = { ...tsConfig.compilerOptions.pathsAlias }; // Eliminar /* de las rutas de alias
        for (const key in pathAlias) {
            const values = pathAlias[key];
            if (values && Array.isArray(values)) {
                for (let i = 0; i < values.length; i++) {
                    if (
                        typeof values[i] === 'string' &&
                        values[i] !== undefined
                    ) {
                        values[i] = values[i]!.replace('/*', '');
                    }
                }
            }
        }

        // Establecer variables de entorno de forma segura
        env.PATH_ALIAS = safeJsonStringify(pathAlias, '{}');
        env.tailwindcss = safeJsonStringify(tsConfig?.tailwindConfig, 'false');
        env.proxyUrl = String(tsConfig?.proxyConfig?.proxyUrl || '');
        env.AssetsOmit = String(tsConfig?.proxyConfig?.assetsOmit || false);
        env.linter = safeJsonStringify(tsConfig?.linter, 'false');
        env.HMR = tsConfig?.hmr === false ? 'false' : 'true';
        env.HMR_EXCLUDE = JSON.stringify(tsConfig?.hmrExclude ?? []);
        env.DEFINE = JSON.stringify(tsConfig?.define ?? {});
        env.VENDOR = tsConfig?.vendor === false ? 'false' : 'true';
        // Vapor: opt-in por config o por atributo `vapor` en algún SFC del proyecto.
        // Se fija antes de compilar porque el runtime de `vue` debe ser el build
        // `runtime-with-vapor` para todo el proyecto (un solo Vue en la app).
        // `VAPOR_FORCE_ALL` solo lo activa la opción de config: el atributo
        // convierte únicamente ese componente y el resto queda en VDOM.
        env.VAPOR = tsConfig?.vapor === true ? 'true' : 'false';
        env.VAPOR_FORCE_ALL = tsConfig?.vapor === true ? 'true' : 'false';
        env.IMPORT_VERSION_ENABLED =
            tsConfig?.importVersion === true ? 'true' : 'false';
        if (tsConfig?.hmrExclude && tsConfig.hmrExclude.length > 0) {
            logger.info(
                `[HMR] Exclusiones activas: ${JSON.stringify(tsConfig.hmrExclude)}`,
            );
        }
        env.tsconfigFile = tsConfig?.tsconfig || './tsconfig.json';

        // Validar y limpiar rutas
        const sourceRoot = cleanPath(
            tsConfig?.compilerOptions?.sourceRoot || './src',
        );
        const outDir = cleanPath(tsConfig?.compilerOptions?.outDir || './dist');

        if (!validatePath(sourceRoot)) {
            throw new Error(`sourceRoot no válido: ${sourceRoot}`);
        }
        if (!validatePath(outDir)) {
            throw new Error(`outDir no válido: ${outDir}`);
        }

        env.PATH_SOURCE = sourceRoot;
        env.PATH_DIST = outDir;
        if (env.VAPOR !== 'true' && projectUsesVapor(sourceRoot)) {
            env.VAPOR = 'true';
            logger.info(
                'Vapor: detectado uso de `<script setup vapor>`/`<template vapor>` en el proyecto',
            );
        }
        env.aditionalWatch = safeJsonStringify(tsConfig?.aditionalWatch, '[]');
        env.bundlers = safeJsonStringify(tsConfig?.bundlers, 'false');

        // Configurar número máximo de workers para type checking
        if (tsConfig?.typeCheckOptions?.maxWorkers) {
            const maxWorkers = Math.max(
                1,
                Math.min(8, Number(tsConfig.typeCheckOptions.maxWorkers)),
            );
            env.TS_MAX_WORKERS = String(maxWorkers);
        }

        // Configuración adicional para compatibilidad
        if (!tsConfig.compilerOptions.sourceRoot) {
            env.tsConfig = safeJsonStringify(tsConfig, '{}');
        }

        loadedConfig = tsConfig;

        logger.info('✅ Configuration loaded and validated successfully');
        return true;
    } catch (error) {
        logger.error(
            `🚩 Error al leer el archivo ${env.PATH_CONFIG_FILE}: ${error}`,
            error,
        );
        return false;
    }
}

/**
 * Inicializa un archivo de configuración seguro por defecto
 */
export async function initConfig(): Promise<boolean> {
    try {
        const fs = await dynamicImport('fs');
        const path = await dynamicImport('path');

        const configPath = path.resolve(
            process.cwd(),
            env.PATH_CONFIG_FILE || 'versacompile.config.ts',
        );

        // Validar que la ruta de destino sea segura
        if (!validatePath(configPath)) {
            throw new Error(`Ruta de configuración no válida: ${configPath}`);
        }

        if (fs.existsSync(configPath)) {
            logger.warn(
                `🚩 El archivo de configuración '${env.PATH_CONFIG_FILE}' ya existe.`,
            );
            return true;
        }

        const configContent = `import { defineConfig } from 'versacompiler/config';

export default defineConfig({
    root: './src',
    build: {
        outDir: './dist',
        bundlers: [
            {
                name: 'appLoader',
                fileInput: './public/module/appLoader.js',
                fileOutput: './public/module/appLoader.prod.js',
            },
        ],
    },
    resolve: {
        alias: {
            '@': 'src',
            'P@': 'public',
        },
    },
    server: {
        proxyUrl: '',
        assetsOmit: true,
        watch: {
            additional: ['./app/templates/**/*.twig', './app/templates/**/*.html'],
        },
    },
    tsconfig: './tsconfig.json',
    tailwindConfig: {
        bin: './node_modules/.bin/tailwindcss',
        input: './src/css/input.css',
        output: './public/css/output.css',
    },
    linter: [
        {
            name: 'oxlint',
            bin: './node_modules/.bin/oxlint',
            configFile: './.oxlintrc.json',
            fix: false,
            paths: ['src/'],
        },
    ],
    plugins: [],
});
`;

        fs.writeFileSync(configPath, configContent, 'utf8');
        logger.info(
            `🚩 Archivo de configuración '${env.PATH_CONFIG_FILE}' creado correctamente.`,
        );
        return true;
    } catch (error) {
        logger.error(
            `🚩 Error al crear el archivo de configuración: ${error}`,
            error,
        );
        return false;
    }
}
