import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as process from 'node:process';
import { env } from 'node:process';

import {
    API,
    DiagnosticCategory,
    flattenDiagnosticMessage,
    type Diagnostic,
    type RawCompilerOptions,
} from 'typescript/sync';

import type { StructuredError } from './pipeline/types';
import {
    CleanTypeScriptError,
    createUnifiedErrorMessage,
    parseTypeScriptErrors,
    ScriptExtractionInfo,
} from './typescript-error-parser';

function toStructuredErrors(errors: CleanTypeScriptError[]): StructuredError[] {
    return errors.map(e => ({
        stage: 'typescript',
        message: e.message,
        severity: e.severity === 'warning' ? 'warning' : 'error',
        loc:
            e.line !== undefined
                ? { line: e.line, column: e.column ?? 0 }
                : undefined,
    }));
}

interface CompileResult {
    error: Error | null;
    data: string | null;
    lang?: string;
}

/**
 * API nativa de TS 7 compartida: un solo proceso Go por ejecución del compilador.
 */
let tsApi: API | undefined;
// cwd fuera del proyecto: las rutas que recibe son absolutas (tsconfig, configDirectory) y transpileModule no
// lee disco. Con cwd en el proyecto, en Windows el proceso Go deja la carpeta bloqueada (EBUSY al borrarla).
const getTsApi = (): API => (tsApi ??= new API({ cwd: os.tmpdir() }));

/** Cierra el proceso Go compartido (API programática, tests); el próximo uso abre otro. */
export const closeTypeScriptApi = (): void => {
    try {
        tsApi?.close();
    } catch {
        // ya había terminado
    }
    tsApi = undefined;
};

/**
 * Equivalente a findConfigFile de TS 6 (TS 7 ya no lo expone): sube directorios
 * desde `fromDir` buscando tsconfig.json.
 */
const findConfigFile = (fromDir: string): string | undefined => {
    let dir = path.resolve(fromDir);
    for (;;) {
        const candidate = path.join(dir, 'tsconfig.json');
        if (fs.existsSync(candidate)) return candidate;
        const parent = path.dirname(dir);
        if (parent === dir) return undefined;
        dir = parent;
    }
};

/**
 * Cache para la configuración de TypeScript para evitar lecturas repetidas
 * ✨ FIX #9: Ahora incluye timestamp para detectar cambios en el archivo
 */
let configCache: {
    path?: string;
    options?: RawCompilerOptions;
    mtime?: number;
} = {};

/**
 * Carga la configuración de TypeScript desde tsconfig.json
 * @param fileName - Nombre del archivo para buscar el tsconfig.json relativo
 * @returns Opciones del compilador TypeScript
 */
export const loadTypeScriptConfig = (fileName: string): RawCompilerOptions => {
    // Siempre buscar primero en la raíz del proyecto
    const rootConfigPath = path.resolve(process.cwd(), 'tsconfig.json');

    // Si no existe en la raíz, buscar desde el directorio del archivo
    const fileDir = path.dirname(fileName);
    const configPath = fs.existsSync(rootConfigPath)
        ? rootConfigPath
        : findConfigFile(fileDir);

    // ✨ FIX #9: Verificar si el archivo cambió comparando timestamp
    if (configPath && fs.existsSync(configPath)) {
        const stats = fs.statSync(configPath);
        const currentMtime = stats.mtimeMs;

        // Usar cache solo si el archivo no cambió
        if (
            configCache.path === configPath &&
            configCache.mtime === currentMtime &&
            configCache.options
        ) {
            return configCache.options;
        }
    }

    let compilerOptions: RawCompilerOptions;

    if (configPath && fs.existsSync(configPath)) {
        const stats = fs.statSync(configPath);
        const currentMtime = stats.mtimeMs;

        try {
            const api = getTsApi();
            const { config, error: configError } =
                api.readConfigFile(configPath);
            if (!configError) {
                const parsedConfig = api.parseJsonConfigFileContent(config, {
                    configDirectory: path.dirname(configPath),
                }); // Usar exactamente la configuración del tsconfig.json del usuario sin modificaciones
                compilerOptions = parsedConfig.options;
                // DEBUG: Verificar las opciones cargadas
                // console.log(`[DEBUG] Opciones de TypeScript cargadas desde ${configPath}:`);
                // console.log(`  noImplicitAny: ${compilerOptions.noImplicitAny}`);
                // console.log(`  strict: ${compilerOptions.strict}`);
            } else {
                throw new Error(
                    `Error al leer tsconfig.json: ${flattenDiagnosticMessage(configError, '\n')}`,
                );
            }
        } catch (error) {
            console.warn(
                `[loadTypeScriptConfig] Error cargando ${configPath}:`,
                error,
            );
            throw new Error(
                `No se puede continuar sin un tsconfig.json válido. Error: ${error}`,
                {
                    cause: error,
                },
            );
        }

        // ✨ FIX #9: Guardar en cache con timestamp
        configCache = {
            path: configPath,
            options: compilerOptions,
            mtime: currentMtime,
        };
        return compilerOptions;
    } else {
        throw new Error(
            `No se encontró tsconfig.json en la raíz del proyecto (${rootConfigPath}) ni en el directorio del archivo. ` +
                `El compilador requiere un tsconfig.json para funcionar correctamente.`,
        );
    }
};

/**
 * ✨ FIX #9: Invalida el cache de configuración de TypeScript
 * Útil cuando se detectan cambios en tsconfig.json o para tests
 */
export function invalidateConfigCache(): void {
    configCache = {};
}

/**
 * Limpia los export {} innecesarios que TypeScript agrega automáticamente
 * @param compiledOutput - Código JavaScript compilado
 * @param originalSource - Código TypeScript original
 * @returns Código limpio sin export {} innecesarios
 */
const cleanupUnnecessaryExports = (
    compiledOutput: string,
    originalSource: string,
): string => {
    // Si el output está vacío o solo contiene export {}
    if (compiledOutput.trim() === 'export {};') {
        return '';
    }

    // Verificar si el código fuente original tiene imports/exports reales
    const hasRealImportsExports =
        /(?:^|\s)(?:import|export)\s+(?!(?:\s*\{\s*\}\s*;?\s*$))/m.test(
            originalSource,
        );

    // Si no hay imports/exports reales, eliminar export {} del final
    if (!hasRealImportsExports) {
        // Buscar el patrón exacto en el archivo
        const exportPattern = /export\s*\{\s*\}\s*;\s*$/m;
        const hasExportAtEnd = exportPattern.test(compiledOutput);

        if (hasExportAtEnd) {
            return compiledOutput.replace(exportPattern, '');
        }
    }

    return compiledOutput;
};

/**
 * Precompila el código TypeScript con pipeline optimizado para máxima performance.
 * @param {string} data - El código TypeScript a precompilar.
 * @param {string} fileName - El nombre del archivo que contiene el código typescript.
 * @param {ScriptExtractionInfo} scriptInfo - Información de extracción de script para archivos Vue (opcional).
 * @returns {Promise<CompileResult>} - Un objeto con el código precompilado o un error.
 */
export const preCompileTS = async (
    data: string,
    fileName: string,
    scriptInfo?: ScriptExtractionInfo,
): Promise<CompileResult> => {
    try {
        // Validación temprana: contenido vacío
        if (!data.trim()) {
            return { error: null, data: data, lang: 'ts' };
        }

        // Cargar configuración de TypeScript desde tsconfig.json
        const compilerOptions = loadTypeScriptConfig(fileName);

        // PASO 1: Transpilación ULTRA RÁPIDA con mínima verificación
        // Optimizaciones agresivas para máxima velocidad
        const transpileResult = getTsApi().transpileModule(data, {
            compilerOptions: {
                ...compilerOptions,
                // Optimizaciones de velocidad
                noLib: true,
                skipLibCheck: true,
                isolatedModules: true,
                // Deshabilitar checks innecesarios
                noResolve: true,
                // ✅ REMOVIDAS opciones obsoletas de TypeScript 5.9:
                // - suppressImplicitAnyIndexErrors (ya no existe)
                // - suppressExcessPropertyErrors (ya no existe)
                allowSyntheticDefaultImports: true,
                // Modo más rápido
                incremental: false, // No usar incremental en transpileModule
                removeComments: env.isPROD === 'true',
                // Si el tsconfig pide source maps, se emiten siempre inline (un
                // .map externo no se escribe y dejaría un sourceMappingURL roto).
                // Solo en dev y para .ts sueltos: en .vue el script es un
                // fragmento del SFC (offsets incorrectos) y en prod la
                // minificación lo invalidaría.
                sourceMap: false,
                declarationMap: false,
                ...(env.isPROD !== 'true' &&
                !scriptInfo &&
                (compilerOptions.sourceMap || compilerOptions.inlineSourceMap)
                    ? { inlineSourceMap: true, inlineSources: true }
                    : // Sin mapa, TS rechaza sourceRoot/mapRoot del tsconfig (TS5051)
                      {
                          inlineSourceMap: false,
                          sourceRoot: undefined,
                          mapRoot: undefined,
                      }),
            },
            fileName,
            // Siempre: son solo errores sintácticos (baratos) y sin ellos un
            // `export const x = {` se "recuperaba" a `{}` y compilaba con éxito
            reportDiagnostics: true,
        });

        // Verificar errores críticos de sintaxis
        if (transpileResult.diagnostics?.length) {
            const criticalErrors = transpileResult.diagnostics.filter(
                (diag: Diagnostic) => {
                    // Solo errores del archivo: los de opciones del tsconfig
                    // (TS5051 sourceRoot, TS5101 baseUrl…) no tienen `file`
                    if (!diag.fileName) return false;
                    if (diag.category !== DiagnosticCategory.Error)
                        return false;

                    const messageText = flattenDiagnosticMessage(diag, '\n');

                    // Ignorar errores de módulo no encontrado
                    return (
                        !messageText.includes('Cannot find module') &&
                        !messageText.includes('Could not find source file') &&
                        diag.code !== 2307 &&
                        diag.code !== 6059
                    );
                },
            );

            if (criticalErrors.length > 0) {
                const cleanErrors = parseTypeScriptErrors(
                    criticalErrors,
                    fileName,
                    data,
                    scriptInfo,
                );
                const errorMessage = createUnifiedErrorMessage(cleanErrors);
                const error = new Error(errorMessage);
                (error as any).diagnostics = toStructuredErrors(cleanErrors);
                return {
                    error,
                    data: null,
                    lang: 'ts',
                };
            }
        }
        // Los tipos (-t) los verifica core-typecheck (project-type-checker.ts) sobre el archivo fuente

        // PASO 3: Devolver resultado optimizado
        let output = transpileResult.outputText;

        // Limpiar export {} innecesarios
        output = cleanupUnnecessaryExports(output, data);

        return { error: null, data: output, lang: 'ts' };
    } catch (error) {
        return {
            error:
                error instanceof Error ? error : new Error('Error desconocido'),
            data: null,
            lang: 'ts',
        };
    }
};
