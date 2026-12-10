import path from 'node:path';
import { env } from 'node:process';

import { logger } from '../../servicios/logger';
import { CompileWorkerPool } from '../compile-worker-pool';
import { integrityValidator } from '../integrity-validator';

import type { TypeCheckDiagnostic } from '../project-type-checker';

import type {
    Plugin,
    StructuredError,
    TransformArgs,
    TransformResult,
} from './types';

let preCompileVue: any;
let preCompileTS: any;
let estandarizaCode: any;
let minifyJS: any;
let getCodeFile: any;
let compileWorkerPool: CompileWorkerPool | null = null;

async function loadVue() {
    if (!preCompileVue) {
        const mod = await import('../vuejs');
        preCompileVue = mod.preCompileVue;
    }
    return preCompileVue;
}

async function loadTypeScript() {
    if (!preCompileTS) {
        const mod = await import('../typescript-manager');
        preCompileTS = mod.preCompileTS;
    }
    return preCompileTS;
}

async function loadTransforms() {
    if (!estandarizaCode) {
        const mod = await import('../transforms');
        estandarizaCode = mod.estandarizaCode;
    }
    return estandarizaCode;
}

async function loadMinify() {
    if (!minifyJS) {
        const mod = await import('../minify');
        minifyJS = mod.minifyJS;
    }
    return minifyJS;
}

async function loadParser() {
    if (!getCodeFile) {
        const mod = await import('../parser');
        getCodeFile = mod.getCodeFile;
    }
    return getCodeFile;
}

function getWorkerPool(): CompileWorkerPool {
    if (!compileWorkerPool) {
        compileWorkerPool = CompileWorkerPool.getInstance();
    }
    return compileWorkerPool;
}

function guessLoader(filePath: string) {
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.vue') return 'vue' as const;
    if (ext === '.ts') return 'ts' as const;
    if (ext === '.json') return 'json' as const;
    if (ext === '.css') return 'css' as const;
    return 'js' as const;
}

function withStageError(stage: string, error: unknown): string {
    const message = error instanceof Error ? error.message : String(error);
    return `${stage}: ${message}`;
}

function extractDiagnostics(error: unknown): StructuredError[] | undefined {
    const diagnostics =
        error instanceof Error ? (error as any).diagnostics : undefined;
    return Array.isArray(diagnostics) ? diagnostics : undefined;
}

export function createCorePlugins(): Plugin[] {
    const loadPlugin: Plugin = {
        name: 'core-load',
        async onLoad(args) {
            try {
                const read = await loadParser();
                const result = await read(args.path);
                if (result.error) {
                    return {
                        errors: [withStageError('file-read', result.error)],
                    };
                }
                return {
                    contents: result.code,
                    loader: guessLoader(args.path),
                };
            } catch (error) {
                return { errors: [withStageError('file-read', error)] };
            }
        },
    };

    // -t: tipos del archivo FUENTE (.vue/.ts/.js con checkJs) dentro del programa de todo el proyecto, como
    // vue-tsc. El chequeo corre en un worker: se lanza al entrar el archivo y su resultado se recoge al final
    // (core-typecheck-result), así compilar y revisar tipos van en paralelo. Con errores de tipos no se escribe.
    const chequeos = new Map<string, Promise<TypeCheckDiagnostic[] | null>>();
    const typeCheckPlugin: Plugin = {
        name: 'core-typecheck',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            // --all revisa el proyecto completo una vez (initCompileAll), no archivo por archivo
            if (env.typeCheck !== 'true' || env.isALL === 'true') return {};
            if (!['vue', 'ts', 'js'].includes(args.loader)) return {};
            const { checkProjectFile } =
                await import('../project-type-checker');
            const chequeo = checkProjectFile(args.path);
            // Si una etapa posterior falla, el resultado no se recoge: que no quede como rechazo sin manejar
            chequeo.catch(() => {});
            chequeos.set(args.path, chequeo);
            return {};
        },
    };

    const typeCheckResultPlugin: Plugin = {
        name: 'core-typecheck-result',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            const chequeo = chequeos.get(args.path);
            if (!chequeo) return {};
            chequeos.delete(args.path);
            try {
                const diagnostics = await chequeo;
                if (!diagnostics?.length) return {};
                const { cleanErrorsFromPlain, createUnifiedErrorMessage } =
                    await import('../typescript-error-parser');
                const clean = cleanErrorsFromPlain(diagnostics, args.path);
                return {
                    errors: [
                        withStageError(
                            'typescript',
                            createUnifiedErrorMessage(clean),
                        ),
                    ],
                    diagnostics: clean.map(e => ({
                        stage: 'typescript',
                        message: e.message,
                        severity: 'error' as const,
                        loc:
                            e.line !== undefined
                                ? { line: e.line, column: e.column ?? 0 }
                                : undefined,
                    })),
                };
            } catch (error) {
                return { errors: [withStageError('typescript', error)] };
            }
        },
    };

    const vuePlugin: Plugin = {
        name: 'core-vue',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            if (args.loader !== 'vue') return {};
            try {
                const useWorkers = env.WORKER_COMPILE === 'true';
                const result = useWorkers
                    ? await getWorkerPool().runTask('vue', {
                          fileName: args.path,
                          source: args.contents,
                          isProd: env.isPROD === 'true',
                      })
                    : await (
                          await loadVue()
                      )(args.contents, args.path, env.isPROD === 'true');
                if (result?.error) {
                    return {
                        errors: [withStageError('vue', result.error)],
                        diagnostics: extractDiagnostics(result.error),
                    };
                }
                return {
                    contents: result.data || '',
                    loader: result.lang === 'ts' ? 'ts' : 'js',
                    meta: {
                        vueScriptInfo: result.scriptInfo,
                        vueScriptLang: result.lang,
                        // --ci: el <script> fuente, para comparar contra el JS compilado
                        ...(env.CHECK_INTEGRITY === 'true' && {
                            integritySource:
                                (await import('vue/compiler-sfc')).parse(
                                    args.contents,
                                ).descriptor.script?.content ?? '',
                            integrityVue: true,
                        }),
                    },
                    diagnostics: result.warnings,
                };
            } catch (error) {
                return {
                    errors: [withStageError('vue', error)],
                    diagnostics: extractDiagnostics(error),
                };
            }
        },
    };

    const tsPlugin: Plugin = {
        name: 'core-ts',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            const isTsFile = args.loader === 'ts';
            const vueLang = args.meta?.vueScriptLang;
            if (!isTsFile && vueLang !== 'ts') return {};
            try {
                const useWorkers = env.WORKER_COMPILE === 'true';
                const result = useWorkers
                    ? await getWorkerPool().runTask('ts', {
                          fileName: args.path,
                          source: args.contents,
                          scriptInfo: args.meta?.vueScriptInfo,
                      })
                    : await (
                          await loadTypeScript()
                      )(args.contents, args.path, args.meta?.vueScriptInfo);
                if (result?.error) {
                    return {
                        errors: [withStageError('typescript', result.error)],
                        diagnostics: extractDiagnostics(result.error),
                    };
                }
                return {
                    contents: result.data || '',
                    loader: 'js',
                    // --ci: la fuente TS (un .vue ya dejó la suya en core-vue)
                    ...(env.CHECK_INTEGRITY === 'true' &&
                        args.meta?.integritySource === undefined && {
                            meta: { integritySource: args.contents },
                        }),
                };
            } catch (error) {
                return {
                    errors: [withStageError('typescript', error)],
                    diagnostics: extractDiagnostics(error),
                };
            }
        },
    };

    const transformPlugin: Plugin = {
        name: 'core-transforms',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            // --ci: lo que salió de compilar .vue → JS y .ts → JS, contra su fuente
            const source = args.meta?.integritySource;
            if (env.CHECK_INTEGRITY === 'true' && typeof source === 'string') {
                const validation = integrityValidator.validate(
                    source,
                    args.contents,
                    `${args.meta?.integrityVue ? 'vue' : 'ts'}:${path.basename(args.path)}`,
                    {
                        requireDefaultExport: args.meta?.integrityVue === true,
                        verbose: env.VERBOSE === 'true',
                        throwOnError: false,
                    },
                );
                if (!validation.valid) {
                    return {
                        errors: [
                            withStageError(
                                'compilation',
                                `Integrity validation failed for ${path.basename(args.path)}: ${validation.errors.join(', ')}`,
                            ),
                        ],
                    };
                }
            }
            try {
                // Le pasa el loader actual: si TS crudo llegó aquí (stage anterior
                // con errores), oxc lo parsea como TS y no explota con sintaxis TS.
                const transform = await loadTransforms();
                const result = await transform(
                    args.contents,
                    args.path,
                    args.loader,
                );
                if (result?.error) {
                    return {
                        errors: [
                            withStageError('standardization', result.error),
                        ],
                    };
                }
                return { contents: result.code || '' };
            } catch (error) {
                return { errors: [withStageError('standardization', error)] };
            }
        },
    };

    const minifyPlugin: Plugin = {
        name: 'core-minify',
        async onTransform(args: TransformArgs): Promise<TransformResult> {
            if (env.isPROD !== 'true') return {};
            try {
                const useWorkers = env.WORKER_COMPILE === 'true';
                const result = useWorkers
                    ? await getWorkerPool().runTask('minify', {
                          fileName: args.path,
                          source: args.contents,
                      })
                    : await (
                          await loadMinify()
                      )(args.contents, args.path, true);
                if (result?.error) {
                    return {
                        errors: [withStageError('minification', result.error)],
                    };
                }
                const minified = result.code || '';

                // Validación de integridad redundante (minify.ts ya valida
                // internamente con throwOnError:false) pero crítica cuando el
                // usuario pide explícitamente --checkIntegrity: hard-fail en
                // vez de degradar en silencio antes de escribir el archivo final.
                if (env.CHECK_INTEGRITY === 'true') {
                    const validation = integrityValidator.validate(
                        args.contents,
                        minified,
                        `compile:${path.basename(args.path)}`,
                        {
                            skipSyntaxCheck: true,
                            verbose: env.VERBOSE === 'true',
                            throwOnError: true,
                        },
                    );
                    if (!validation.valid) {
                        return {
                            errors: [
                                withStageError(
                                    'minification',
                                    new Error(
                                        `Compilation integrity check failed for ${path.basename(args.path)}: ${validation.errors.join(', ')}`,
                                    ),
                                ),
                            ],
                        };
                    }
                }

                return { contents: minified };
            } catch (error) {
                return { errors: [withStageError('minification', error)] };
            }
        },
    };

    const logPlugin: Plugin = {
        name: 'core-log',
        onEnd(args) {
            if (!args.errors.length) return;
            if (env.VERBOSE === 'true') {
                logger.warn(`Pipeline errores: ${args.errors.length}`);
            }
        },
    };

    return [
        loadPlugin,
        typeCheckPlugin,
        vuePlugin,
        tsPlugin,
        transformPlugin,
        minifyPlugin,
        typeCheckResultPlugin,
        logPlugin,
    ];
}
