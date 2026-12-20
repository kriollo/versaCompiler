import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { cwd, env } from 'node:process';

// Type casting para evitar problemas de tipos con Vue SFC
// `vue` es peerDependency: se usa el compiler-sfc del proyecto. El propio (devDependency) solo
// carga, bajo demanda, si el proyecto no tiene Vue 3 (desarrollo del compilador y tests).
let fallbackCompiler: any = null;
const loadFallbackCompiler = async (): Promise<any> => {
    if (fallbackCompiler) return fallbackCompiler;
    try {
        fallbackCompiler = await import('vue/compiler-sfc');
    } catch {
        throw new Error(
            'Para compilar archivos .vue instala vue (>= 3.5) en el proyecto: pnpm add vue',
        );
    }
    return fallbackCompiler;
};
// Compilador del último preCompileVue, para los code frames de los diagnósticos
let frameCompiler: any = null;

/**
 * Minificador de CSS para --prod sobre el AST de PostCSS que ya usa compileStyle (sin
 * dependencias): quita comentarios (salvo `/*!`) y espacios entre nodos. Los valores solo se
 * colapsan si no tienen comillas, así `content: "\\f101"` o `"Open  Sans"` no cambian.
 */
const collapse = (v: string) =>
    /["']/.test(v) ? v.trim() : v.replace(/\s+/g, ' ').trim();
const minifyCssPlugin = {
    postcssPlugin: 'versa-minify-css',
    OnceExit(root: any) {
        root.walk((node: any) => {
            if (node.type === 'comment') {
                if (!node.text.startsWith('!')) node.remove();
                return;
            }
            node.raws.before = '';
            node.raws.after = '';
            if (node.type === 'decl') {
                node.raws.between = ':';
                node.value = collapse(node.value);
                delete node.raws.value;
            } else if (node.type === 'rule') {
                node.raws.between = '';
                node.raws.semicolon = false;
                node.selector = node.selectors
                    .map((sel: string) =>
                        /["']/.test(sel)
                            ? sel
                            : sel
                                  .replace(/\s*([>+~])\s*/g, '$1')
                                  .replace(/\s+/g, ' '),
                    )
                    .join(',');
            } else if (node.type === 'atrule') {
                node.raws.between = '';
                node.raws.semicolon = false;
                node.raws.afterName = node.params ? ' ' : '';
                node.params = collapse(node.params);
            }
        });
        root.raws.after = '';
        root.raws.semicolon = false;
    },
};

import { logger } from '../servicios/logger';

import { defaultErrorReporter } from './error-reporter';
import { VAPOR_TAG_RE } from '../servicios/readConfig';
import { parser } from './parser';
import type { StructuredError } from './pipeline/types';

/** Símbolo del componente en la salida Vapor (equivalente a `_sfc_main` de Vite). */
const VAPOR_COMPONENT_VAR = '__versa_sfc__';

/** Vue >= 3.6 es la primera versión con modo Vapor. */
export function vueSupportsVapor(version: string | null | undefined): boolean {
    if (!version) return false;
    const m = /^(\d+)\.(\d+)/.exec(version);
    if (!m) return false;
    const major = Number(m[1]);
    const minor = Number(m[2]);
    return major > 3 || (major === 3 && minor >= 6);
}

interface ProjectVueCompiler {
    compiler: any;
    version: string | null;
}

let projectVueCache: { root: string; value: ProjectVueCompiler | null } | null =
    null;

/**
 * `vue/compiler-sfc` del proyecto consumidor (`cwd`), si existe.
 * Se resuelve con `createRequire` para respetar el `node_modules` del proyecto
 * (puede ser una versión distinta a la que trae VersaCompiler).
 */
export function getProjectVueCompiler(): ProjectVueCompiler | null {
    const root = cwd();
    if (projectVueCache?.root === root) return projectVueCache.value;
    let value: ProjectVueCompiler | null = null;
    try {
        const req = createRequire(path.join(root, 'package.json'));
        const pkgPath = req.resolve('vue/package.json');
        const version =
            JSON.parse(readFileSync(pkgPath, 'utf-8')).version ?? null;
        const compilerPath = req.resolve('vue/compiler-sfc');
        const loaded = req(compilerPath);
        const compiler = loaded?.parse ? loaded : loaded?.default;
        if (compiler?.parse) value = { compiler, version };
    } catch {
        value = null;
    }
    projectVueCache = { root, value };
    return value;
}

// Lazy loading para chalk
let chalk: any;
async function loadChalk() {
    if (!chalk) {
        chalk = (await import('chalk')).default;
    }
    return chalk;
}

// ✨ NUEVA OPTIMIZACIÓN: Sistema de cache para inyecciones HMR
interface HMRInjectionCacheEntry {
    contentHash: string;
    injectedCode: string;
    hasRefImport: boolean;
    timestamp: number;
}

class VueHMRInjectionCache {
    private static instance: VueHMRInjectionCache;
    private cache = new Map<string, HMRInjectionCacheEntry>();
    private readonly MAX_CACHE_SIZE = 100;
    private readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutos

    static getInstance(): VueHMRInjectionCache {
        if (!VueHMRInjectionCache.instance) {
            VueHMRInjectionCache.instance = new VueHMRInjectionCache();
        }
        return VueHMRInjectionCache.instance;
    }

    /**
     * Genera un hash del contenido original para detectar cambios
     */
    private generateContentHash(data: string): string {
        return createHash('md5').update(data).digest('hex');
    }

    /**
     * Obtiene código HMR inyectado desde cache o lo genera
     */
    getOrGenerateHMRInjection(
        originalData: string,
        fileName: string,
    ): {
        injectedData: string;
        cached: boolean;
    } {
        const contentHash = this.generateContentHash(originalData);
        const cacheKey = `${fileName}:${contentHash}`;

        // Verificar cache
        const cached = this.cache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
            return {
                injectedData: cached.injectedCode,
                cached: true,
            };
        }

        // Generar nueva inyección HMR
        const vueImportPattern =
            /import\s*\{[^}]*\bref\b[^}]*\}\s*from\s*['"]vue['"]/;
        const hasRefImport = vueImportPattern.test(originalData);

        // ✨ FIX: Construir el import dinámicamente para evitar que el compilador lo transforme
        const vueRefImport =
            ['import', '{ ref }', 'from', '"vue"'].join(' ') + ';';
        const varContent = `
            ${hasRefImport ? '' : vueRefImport}
            const versaComponentKey = ref(0);
            `;

        let injectedData: string;
        const ifExistScript = originalData.includes('<script');

        if (!ifExistScript) {
            injectedData =
                `<script setup lang="ts">${varContent}</script>\n` +
                originalData;
        } else {
            injectedData = originalData.replace(
                /(<script.*?>)/,
                `$1${varContent}`,
            );
        }

        // Inyectar :key en el primer elemento hijo del template.
        // Dos pasos para evitar backtracking catastrófico (ReDoS) que ocurría con
        // el pattern combinado /(<template[^>]*>[\s\S]*?)(<(\w+)([^>]*?))(\/?>)/
        const templateTagMatch = /(<template[^>]*>)/.exec(injectedData);
        if (templateTagMatch) {
            const templateEnd =
                templateTagMatch.index + templateTagMatch[0].length;
            const afterTemplate = injectedData.slice(templateEnd);
            // Buscar el primer tag de elemento (ignora espacios/comentarios) justo después del <template>.
            // Los valores entre comillas se saltan enteros: un `>` en v-if="total > 0" no cierra la etiqueta
            const firstChildMatch =
                /^(\s*)(<(\w+)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?>))/.exec(
                    afterTemplate,
                );
            if (firstChildMatch) {
                const [
                    ,
                    whitespace = '',
                    fullTag = '',
                    tagName,
                    attrs = '',
                    closing,
                ] = firstChildMatch;
                if (!attrs.includes(':key=') && !attrs.includes('key=')) {
                    const isSelfClosing = closing === '/>';
                    const newTag = isSelfClosing
                        ? `<${tagName}${attrs} :key="versaComponentKey" />`
                        : `<${tagName}${attrs} :key="versaComponentKey">`;
                    injectedData =
                        injectedData.slice(0, templateEnd) +
                        whitespace +
                        newTag +
                        afterTemplate.slice(whitespace.length + fullTag.length);
                }
            }
        }

        // Cachear resultado
        this.cache.set(cacheKey, {
            contentHash,
            injectedCode: injectedData,
            hasRefImport,
            timestamp: Date.now(),
        });

        // Limpiar cache si es necesario
        this.evictIfNeeded();

        return {
            injectedData,
            cached: false,
        };
    }

    /**
     * Limpia entradas de cache cuando se excede el límite (O(n) en lugar de O(n log n))
     */
    private evictIfNeeded(): void {
        if (this.cache.size <= this.MAX_CACHE_SIZE) return;

        // Eliminar la entrada más antigua con un solo barrido O(n)
        let oldestKey = '';
        let oldestTime = Infinity;
        for (const [key, entry] of this.cache) {
            if (entry.timestamp < oldestTime) {
                oldestTime = entry.timestamp;
                oldestKey = key;
            }
        }
        if (oldestKey) this.cache.delete(oldestKey);
    }

    /**
     * Limpia entradas expiradas
     */
    cleanExpired(): void {
        const now = Date.now();
        for (const [key, entry] of this.cache.entries()) {
            if (now - entry.timestamp > this.CACHE_TTL) {
                this.cache.delete(key);
            }
        }
    }

    /**
     * Obtiene estadísticas del cache
     */
    getStats() {
        return {
            size: this.cache.size,
            maxSize: this.MAX_CACHE_SIZE,
            ttl: this.CACHE_TTL,
        };
    }

    /**
     * Limpia todo el cache
     */
    clear(): void {
        this.cache.clear();
    }
}

// Instancia global del cache HMR
const hmrInjectionCache = VueHMRInjectionCache.getInstance();

const getComponentsVueMap = async (ast: any): Promise<string[]> => {
    let components: string[] = [];
    const importsStatic = ast?.module?.staticImports;
    if (importsStatic) {
        const vueImports = importsStatic.filter((item: any) =>
            item.moduleRequest.value.endsWith('.vue'),
        );
        components = vueImports.map((item: any) => {
            return item.entries.map((entry: any) => entry.localName.value);
        });
        components = components.flat();
    }
    return components;
};

/**
 * Convierte un error/tip crudo de @vue/compiler-sfc en un StructuredError
 * con ubicación remapeada al archivo .vue original (compensando el bloque
 * en el que ocurrió y, en dev, el desplazamiento de líneas de la inyección HMR).
 */
function toStructuredError(
    e: unknown,
    source: string,
    stage: string,
    severity: 'error' | 'warning',
    blockStartLine: number,
    injectedLineDelta: number,
): StructuredError {
    const anyE = e as any;
    const message = typeof e === 'string' ? e : anyE?.message || String(e);
    const rawLoc = typeof e === 'string' ? undefined : anyE?.loc;

    let loc: StructuredError['loc'];
    let codeFrame: string | undefined;

    if (rawLoc?.start) {
        loc = {
            line: Math.max(
                1,
                blockStartLine - 1 + rawLoc.start.line - injectedLineDelta,
            ),
            column: rawLoc.start.column,
            endLine: rawLoc.end
                ? Math.max(
                      1,
                      blockStartLine - 1 + rawLoc.end.line - injectedLineDelta,
                  )
                : undefined,
            endColumn: rawLoc.end?.column,
        };
        if (typeof frameCompiler?.generateCodeFrame === 'function') {
            try {
                codeFrame = frameCompiler.generateCodeFrame(
                    source,
                    rawLoc.start.offset,
                    rawLoc.end?.offset ?? rawLoc.start.offset + 1,
                );
            } catch {
                // best-effort: si falla el generador de frame, seguimos sin él
            }
        }
    } else if (
        typeof anyE?.line === 'number' &&
        typeof anyE?.column === 'number'
    ) {
        // Errores estilo postcss (compileStyle) que no traen .loc de Vue
        loc = {
            line: Math.max(
                1,
                blockStartLine - 1 + anyE.line - injectedLineDelta,
            ),
            column: anyE.column,
        };
    }

    return { stage, message, severity, loc, codeFrame };
}

function buildVueDiagnostics(
    errors: unknown[] | undefined,
    source: string,
    stage: string,
    severity: 'error' | 'warning' = 'error',
    blockStartLine = 1,
    injectedLineDelta = 0,
): StructuredError[] {
    if (!errors?.length) return [];
    return errors.map(e =>
        toStructuredError(
            e,
            source,
            stage,
            severity,
            blockStartLine,
            injectedLineDelta,
        ),
    );
}

/**
 * Precompila un componente Vue.
 * @param {string} data - El código del componente Vue.
 * @param {string} source - La fuente del componente Vue.
 * @returns {Promise<Object>} - Un objeto con el código precompilado o un error.
 */
export const preCompileVue = async (
    data: string,
    source: string,
    isProd = false,
): Promise<{
    error: Error | null;
    data: string | null;
    lang: 'ts' | 'js' | null;
    scriptInfo?: {
        startLine: number;
        content: string;
    };
    warnings?: StructuredError[];
}> => {
    try {
        const fileName = path.basename(source).replace('.vue', '');

        if (!data || data.trim().length === 0) {
            return {
                error: null,
                data: 'export default {};',
                lang: 'js',
                scriptInfo: undefined,
            };
        }

        const originalData = data;
        const allWarnings: StructuredError[] = [];
        const parseOptions = () => ({
            filename: fileName,
            sourceMap: !isProd,
            sourceRoot: path.dirname(source),
            templateParseOptions: {
                comments: !isProd, // ✨ Eliminar comentarios HTML del template
            },
        });

        // --- Modo Vapor (Vue 3.6) ---------------------------------------
        // Se detecta antes de inyectar HMR: en Vapor no se inyecta
        // `versaComponentKey` ni `:key` (el HMR usa __VUE_HMR_RUNTIME__).
        // El compiler-sfc del proyecto (como Vite): el código generado tiene que calzar con SU
        // runtime (p. ej. Vue 3.5 en proyectos que aún no migran), no con el Vue de VersaCompiler.
        const projectVueForVdom = getProjectVueCompiler();
        let compiler: any = projectVueForVdom?.version?.startsWith('3.')
            ? projectVueForVdom!.compiler
            : await loadFallbackCompiler();
        frameCompiler = compiler;
        let isVapor = false;
        let descriptor: any;
        let errors: any[];
        let injectedLineDelta = 0;

        const wantsVapor =
            VAPOR_TAG_RE.test(originalData) || env.VAPOR_FORCE_ALL === 'true';
        if (wantsVapor) {
            const projectVue = getProjectVueCompiler();
            const projectSupportsVapor = projectVue
                ? vueSupportsVapor(projectVue.version)
                : false;
            const probe: any = projectSupportsVapor
                ? projectVue!.compiler
                : compiler;
            let probeDescriptor: any = null;
            try {
                probeDescriptor = probe.parse(
                    originalData,
                    parseOptions(),
                ).descriptor;
            } catch {
                probeDescriptor = null; // el parse real reportará el error
            }
            if (probeDescriptor?.vapor) {
                isVapor = true;
            } else if (env.VAPOR_FORCE_ALL === 'true' && probeDescriptor) {
                // Forzado global (config `vapor: true`): SFC con <script setup> o solo <template>.
                // Un <script> normal no puede ser Vapor (lo exige compiler-sfc).
                const canForce =
                    !!probeDescriptor.scriptSetup ||
                    (!probeDescriptor.script && !probeDescriptor.scriptSetup);
                if (canForce) {
                    isVapor = true;
                } else if (probeDescriptor.script) {
                    allWarnings.push({
                        stage: 'vue-script',
                        severity: 'warning',
                        message: `El componente ${source} usa <script> sin <script setup>: no se puede compilar en Vapor, se compila en VDOM.`,
                    });
                }
            }
            if (isVapor) {
                if (!projectSupportsVapor || !projectVue) {
                    throw new Error(
                        `Vapor mode requiere vue >= 3.6 instalado en el proyecto (detectado: ${projectVue?.version ?? 'vue no instalado'}).`,
                    );
                }
                compiler = projectVue.compiler;
                frameCompiler = compiler;
            }
        }

        if (isVapor) {
            ({ descriptor, errors } = compiler.parse(
                originalData,
                parseOptions(),
            ));
        } else {
            if (!isProd) {
                const { injectedData } =
                    hmrInjectionCache.getOrGenerateHMRInjection(data, fileName);
                data = injectedData;
            }
            // En dev, la inyección HMR puede añadir líneas antes del contenido
            // original; se resta este delta para que los diagnósticos apunten a
            // la línea real del archivo que el usuario edita.
            injectedLineDelta =
                data === originalData
                    ? 0
                    : data.split('\n').length - originalData.split('\n').length;
            ({ descriptor, errors } = compiler.parse(data, parseOptions()));
        }

        if (errors.length) {
            const diagnostics = buildVueDiagnostics(
                errors,
                data,
                'vue-parse',
                'error',
                1,
                injectedLineDelta,
            );
            const err = new Error(
                `Error al analizar el componente Vue ${source}:\n${errors.map((e: any) => e.message).join('\n')}`,
            );
            (err as any).diagnostics = diagnostics;
            throw err;
        }
        // Id estable derivado de la ruta: sobrevive entre recompilaciones HMR
        // (scopeId, __hmrId) a diferencia de Math.random().
        const id = createHash('sha1')
            .update(path.relative(cwd(), source).replace(/\\/g, '/'))
            .digest('hex')
            .slice(0, 8);
        const scopeId = descriptor.styles.some((s: any) => s.scoped)
            ? `data-v-${id}`
            : null;
        // Firma del bloque <script> original: el cliente HMR la compara entre
        // versiones para saber si una edición tocó solo template/estilos y
        // puede usar `rerender` (conserva el estado del setup) en vez de `reload`.
        // `cssVars` entra en la firma: `v-bind()` en <style> genera código en
        // setup (`useCssVars`), así que editarlo exige `reload`.
        const hmrSignature = (...extra: string[]) =>
            createHash('sha1')
                .update(
                    [
                        descriptor.script?.content ?? '',
                        descriptor.scriptSetup?.content ?? '',
                        (descriptor.cssVars ?? []).join(','),
                        ...extra,
                    ].join('\n'),
                )
                .digest('hex')
                .slice(0, 8);
        const scriptHMRSignature = hmrSignature();

        // --- 1. Compilación del Script ---
        let scriptContent: string;
        let scriptLang: 'ts' | 'js' = 'js';
        let scriptBindings: any | undefined;
        // Variable del componente: compileScript la emite con `genDefaultAs` (VDOM y Vapor)
        const componentName = isVapor
            ? VAPOR_COMPONENT_VAR
            : `${fileName.replace(/[^a-zA-Z0-9_$]/g, '').replace(/^[0-9]/, '_$&') || 'component'}_component`;
        let scriptType: 'script' | 'scriptSetup' | undefined;
        if (descriptor.script || descriptor.scriptSetup) {
            scriptType = descriptor.script ? 'script' : 'scriptSetup';
            const scriptToCompile =
                descriptor.script || descriptor.scriptSetup!;

            const scriptCompileOptions: any = {
                id,
                isProd,
                sourceMap: !isProd,
                inlineTemplate: false, // Siempre compilar por separado para tener control
                propsDestructure: true,
                genDefaultAs: componentName,
                ...(isVapor ? { vapor: true } : {}),
                templateOptions: {
                    compilerOptions: {
                        mode: 'module',
                        scopeId,
                        prefixIdentifiers: true,
                        hoistStatic: isProd,
                        cacheHandlers: isProd,
                        nodeTransforms: [],
                        directiveTransforms: {},
                    },
                    transformAssetUrls: true,
                },
                customElement: false,
            };
            const compiledScriptResult = compiler.compileScript(
                descriptor,
                scriptCompileOptions,
            );

            scriptContent = compiledScriptResult.content;
            scriptLang =
                scriptToCompile.lang?.toLowerCase() === 'ts' ||
                scriptToCompile.lang?.toLowerCase() === 'typescript'
                    ? 'ts'
                    : 'js';
            scriptBindings = compiledScriptResult.bindings;

            if (compiledScriptResult.warnings?.length) {
                allWarnings.push(
                    ...buildVueDiagnostics(
                        compiledScriptResult.warnings,
                        data,
                        'vue-script',
                        'warning',
                        1,
                        injectedLineDelta,
                    ),
                );
            }
        } else if (isVapor) {
            // SFC solo <template vapor>: no hay script que compileScript pueda
            // transformar, se sintetiza la definición Vapor.
            // `__file` solo en dev (devtools): en --prod expondría la ruta absoluta del servidor
            scriptContent = `const ${VAPOR_COMPONENT_VAR} = { __vapor: true, __name: ${JSON.stringify(fileName)}${isProd ? '' : `, __file: ${JSON.stringify(source)}`} };`;
            scriptLang = 'js';
        } else {
            scriptContent = `const ${componentName} = {};`;
            scriptLang = 'js';
        }

        const ast = await parser(
            `temp.${scriptLang}`,
            scriptContent,
            scriptLang,
        );

        if (ast?.errors.length > 0) {
            const scriptBlock = descriptor.script || descriptor.scriptSetup;
            const scriptStartLine = scriptBlock?.loc?.start?.line ?? 1;
            const diagnostics = ast.errors.map((e: any) => {
                const detailed = defaultErrorReporter.analyzeParsingError(
                    e,
                    scriptContent,
                    source,
                );
                const structured: StructuredError = {
                    stage: 'vue-script',
                    message: detailed.message,
                    severity: 'error',
                };
                if (detailed.line) {
                    structured.loc = {
                        line: Math.max(1, scriptStartLine - 1 + detailed.line),
                        column: detailed.column ?? 0,
                    };
                    structured.codeFrame = detailed.codeContext;
                }
                return structured;
            });
            const err = new Error(
                `Error al analizar el script del componente Vue ${source}:\n${ast.errors
                    .map((e: any) => e.message)
                    .join('\n')}`,
            );
            (err as any).diagnostics = diagnostics;
            throw err;
        }
        const components = await getComponentsVueMap(ast);
        // Componentes que el template usa (null: no hubo template compilado)
        let templateComponents: string[] | null = null;

        // En Vapor los componentes importados se resuelven desde `$setup`
        // (`_createComponent($setup.Child, …)`): si se borra el binding, el
        // template pasa a `_createAssetComponent("Child")` (resolución runtime).
        if (scriptBindings && !isVapor) {
            Object.keys(scriptBindings).forEach(key => {
                if (components.includes(key)) {
                    delete scriptBindings[key];
                }
            });
        } // --- 2. Compilación de la Plantilla (CORREGIDA) ---
        let templateCode = '';
        if (descriptor.template) {
            const templateCompileOptions: any = {
                source: descriptor.template.content,
                filename: `${fileName}.vue`,
                id,
                scoped: !!scopeId,
                slotted: descriptor.slotted,
                isProd,
                ...(isVapor ? { vapor: true } : {}),
                compilerOptions: {
                    scopeId,
                    mode: 'module',
                    bindingMetadata: scriptBindings,
                    prefixIdentifiers: true,
                    hoistStatic: isProd,
                    cacheHandlers: isProd,
                    runtimeGlobalName: 'Vue',
                    runtimeModuleName: 'vue',
                    whitespace: 'condense',
                    ssr: false,
                    comments: !isProd, // ✨ Eliminar comentarios HTML del template
                    nodeTransforms: [],
                    directiveTransforms: {},
                },
            };
            const compiledTemplateResult = compiler.compileTemplate(
                templateCompileOptions,
            );
            const templateStartLine = descriptor.template.loc?.start?.line ?? 1;

            if (compiledTemplateResult.errors?.length > 0) {
                const diagnostics = buildVueDiagnostics(
                    compiledTemplateResult.errors,
                    descriptor.template.content,
                    'vue-template',
                    'error',
                    templateStartLine,
                    injectedLineDelta,
                );
                const err = new Error(
                    `Error al compilar la plantilla del componente Vue ${source}:\n${compiledTemplateResult.errors
                        .map((e: any) =>
                            typeof e === 'string' ? e : e.message,
                        )
                        .join('\n')}`,
                );
                (err as any).diagnostics = diagnostics;
                throw err;
            }
            templateCode = compiledTemplateResult.code;

            if (compiledTemplateResult.tips?.length) {
                allWarnings.push(
                    ...buildVueDiagnostics(
                        compiledTemplateResult.tips,
                        descriptor.template.content,
                        'vue-template',
                        'warning',
                        templateStartLine,
                        injectedLineDelta,
                    ),
                );
            }

            // Componentes usados en el template que Vue no pudo resolver vía
            // bindingMetadata (candidatos a import olvidado o typo en el tag).
            // Vue marca las referencias recursivas a sí mismo (un componente
            // que se renderiza a sí mismo en su propio template, vía
            // defineOptions({ name: '...' })) con el sufijo "__self" en
            // components — se resuelve en runtime contra la propia instancia
            // (this.$options.name), no es un import faltante.
            const usedComponents: string[] = (
                compiledTemplateResult.ast?.components ?? []
            ).filter((name: string) => !name.endsWith('__self'));
            templateComponents = usedComponents;
            const unimported = usedComponents.filter(
                (name: string) =>
                    /^[A-Z]/.test(name) && !components.includes(name),
            );
            for (const name of unimported) {
                allWarnings.push({
                    stage: 'vue-template',
                    severity: 'warning',
                    message: `El componente <${name}> se usa en el template pero no se encontró su import en <script>.`,
                });
            }
        } else {
            const chalkInstance = await loadChalk();
            logger.warn(
                chalkInstance.yellow(
                    `Advertencia: El componente Vue ${source} no tiene una sección de plantilla.`,
                ),
            );
        }

        const finalCompiledScript = {
            content: scriptContent,
            lang: scriptLang,
            type: scriptType,
        };

        const finalCompiledTemplate = {
            code: templateCode,
        };
        let customBlocks = '';
        if (descriptor.customBlocks.length > 0) {
            customBlocks =
                descriptor.customBlocks[0]?.content.slice(0, -1) ?? '';
        }

        // Compile styles
        const compiledStyles = descriptor.styles.map((style: any) => {
            const lang = style.lang?.toLowerCase();
            let currentPreprocessLang:
                | 'less'
                | 'sass'
                | 'scss'
                | 'styl'
                | 'stylus'
                | undefined = undefined;

            if (
                lang === 'scss' ||
                lang === 'sass' ||
                lang === 'less' ||
                lang === 'styl' ||
                lang === 'stylus'
            ) {
                currentPreprocessLang = lang;
            }

            return compiler.compileStyle({
                id,
                source: style.content,
                scoped: style.scoped,
                preprocessLang: currentPreprocessLang,
                isProd,
                trim: true,
                filename: `${fileName}.vue`,
                ...(isProd ? { postcssPlugins: [minifyCssPlugin] } : {}),
            });
        });

        const styleErrors = compiledStyles.flatMap(
            (result: any, idx: number) => {
                if (!result.errors?.length) return [];
                const style = descriptor.styles[idx];
                return buildVueDiagnostics(
                    result.errors,
                    style?.content ?? '',
                    'vue-style',
                    'error',
                    style?.loc?.start?.line ?? 1,
                    injectedLineDelta,
                );
            },
        );
        for (const e of styleErrors)
            e.message = withPreprocessorHint(e.message);
        if (styleErrors.length) {
            const err = new Error(
                `Error al compilar los estilos del componente Vue ${source}:\n${styleErrors
                    .map(e => e.message)
                    .join('\n')}`,
            );
            (err as any).diagnostics = styleErrors;
            throw err;
        }

        // data-versa-hmr-component permite a VueHRM.js eliminar style tags
        // de ciclos HMR anteriores para evitar acumulación de estilos duplicados.
        const sanitizedForAttr = fileName.replace(/[^a-zA-Z0-9_-]/g, '');
        const insertStyles = compiledStyles.length
            ? `(function(){
                    let styleTag = document.createElement('style');
                    styleTag.setAttribute('data-v-${id}', '');
                    ${isProd ? '' : `styleTag.setAttribute('data-versa-hmr-component', '${sanitizedForAttr}');`}
                    styleTag.innerHTML = ${JSON.stringify(compiledStyles.map((s: any) => s.code).join(isProd ? '' : '\n'))};
                    document.head.appendChild(styleTag);
                })();`
            : '';

        let output: string;
        if (isVapor) {
            // --- Ensamblado Vapor ------------------------------------------
            // `compileScript` ya emitió `const __versa_sfc__ = …` (con
            // `genDefaultAs`), y `compileTemplate` un `export function render`.
            // El runtime HMR oficial de Vue localiza el componente por
            // `__hmrId`; `__hmrScriptId` permite distinguir edición de script
            // (`reload`) de edición de plantilla/estilos (`rerender`, conserva
            // el estado del setup).
            const templateBody = finalCompiledTemplate.code.replace(
                /\bexport\s+function\s+render\b/,
                'function render',
            );
            const hasRenderFunction = /\bfunction\s+render\s*\(/.test(
                templateBody,
            );
            if (!hasRenderFunction && descriptor.template) {
                logger.warn(
                    'Warning: No render function found in compiled output',
                );
            }
            output = `
            ${insertStyles}
            ${finalCompiledScript.content}
            ${templateBody}
            ${hasRenderFunction ? `${VAPOR_COMPONENT_VAR}.render = render;` : ''}
            ${scopeId ? `${VAPOR_COMPONENT_VAR}.__scopeId = ${JSON.stringify(scopeId)};` : ''}
            ${!isProd ? `${VAPOR_COMPONENT_VAR}.__hmrId = ${JSON.stringify(id)};` : ''}
            ${!isProd ? `${VAPOR_COMPONENT_VAR}.__hmrScriptId = ${JSON.stringify(scriptHMRSignature)};` : ''}
            ${!isProd ? `(globalThis.__VERSA_HMR_DEFS__ = globalThis.__VERSA_HMR_DEFS__ || new Map()).set(${JSON.stringify(id)}, ${VAPOR_COMPONENT_VAR});` : ''}
            ${customBlocks}

            export default ${VAPOR_COMPONENT_VAR};
        `;
        } else {
            output = `
            ${insertStyles}
            ${finalCompiledScript.content}
            ${finalCompiledTemplate.code}
        `; // Sanitizar el nombre del archivo para crear un nombre de variable JavaScript válido
            // Solo los imports de .vue que el template usa: un `import { KEY } from
            // './X.vue'` no es un componente y, evaluado en el top-level, rompe (TDZ)
            // cuando X.vue también importa este archivo
            const pascal = (s: string) =>
                s
                    .replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
                    .replace(/^\w/, c => c.toUpperCase());
            const usedSet =
                templateComponents && new Set(templateComponents.map(pascal));
            const registered = usedSet
                ? components.filter(c => usedSet.has(pascal(c)))
                : components;

            // MEJORAR: Manejo más robusto de render function
            if (output.includes('export function render')) {
                output = output.replace(
                    'export function render',
                    `function render_${componentName}`,
                );
            }

            // AÑADIR: Verificar si render fue generado correctamente
            const hasRenderFunction =
                output.includes(`render_${componentName}`) ||
                output.includes('function render(');

            if (!hasRenderFunction && descriptor.template) {
                logger.warn(
                    'Warning: No render function found in compiled output',
                );
            }

            // name/components del propio script ganan (como cuando iban primero en el literal)
            const finishComponent = `
            ${isProd ? '' : `${componentName}.__file = ${JSON.stringify(source)};`}
            if (!${componentName}.__name) ${componentName}.__name = ${JSON.stringify(fileName)};
            if (!${componentName}.name) ${componentName}.name = ${JSON.stringify(fileName)};
            if (!${componentName}.components) ${componentName}.components = { ${registered.join(', ')} };
            ${hasRenderFunction ? `${componentName}.render = render_${componentName};` : ''}
            ${scopeId ? `${componentName}.__scopeId = '${scopeId}';` : ''}
            ${!isProd ? `${componentName}.__hmrId = ${JSON.stringify(id)};` : ''}
            ${!isProd ? `${componentName}.__hmrScriptId = ${JSON.stringify(hmrSignature(registered.join(',')))};` : ''}
            ${!isProd ? `(globalThis.__VERSA_HMR_DEFS__ = globalThis.__VERSA_HMR_DEFS__ || new Map()).set(${JSON.stringify(id)}, ${componentName});` : ''}
            ${customBlocks}

            export default ${componentName};        `;
            output = `${output}\n${finishComponent}`;
        }

        // 🚀 OPTIMIZACIÓN CRÍTICA: Evitar crear scriptInfo si no hay script
        // originalData NO se incluye en scriptInfo para evitar retener la cadena completa
        // del .vue en memoria. Se pasa por separado como sourceCode en parseTypeScriptErrors.
        const result: {
            lang: 'ts' | 'js';
            error: null;
            data: string;
            scriptInfo?: {
                startLine: number;
                content: string;
            };
            warnings?: StructuredError[];
        } = {
            lang: finalCompiledScript.lang,
            error: null,
            data: output,
        };

        // Solo agregar scriptInfo cuando realmente hay script (evita overhead)
        if (descriptor.script || descriptor.scriptSetup) {
            result.scriptInfo = {
                startLine:
                    (descriptor.script || descriptor.scriptSetup)!.loc?.start
                        .line || 1,
                content: (descriptor.script || descriptor.scriptSetup)!.content,
            };
        }

        if (allWarnings.length) {
            result.warnings = allWarnings;
            const chalkInstance = await loadChalk();
            for (const w of allWarnings) {
                const where = w.loc ? `:${w.loc.line}:${w.loc.column}` : '';
                logger.warn(
                    chalkInstance.yellow(`⚠ ${source}${where} — ${w.message}`),
                );
            }
        }

        return result;
    } catch (error) {
        // El error llega al resumen/overlay; el detalle completo solo en --verbose
        if (env.VERBOSE === 'true') {
            logger.error('Vue compilation error:', error);
        }
        const normalized =
            error instanceof Error ? error : new Error(String(error));
        normalized.message = withPreprocessorHint(normalized.message);
        return {
            lang: null,
            error: normalized,
            data: null,
            scriptInfo: undefined,
        };
    }
};

// ✨ NUEVA FUNCIÓN: Exportar funcionalidades del cache HMR para uso externo
/** `<style lang="scss">` sin `sass` instalado: decir cómo arreglarlo. */
function withPreprocessorHint(message: string): string {
    // En la misma línea del error: el mensaje de Node sigue con "Require stack"
    return message.replace(
        /Cannot find module '(sass|sass-embedded|less|stylus)'/,
        (match, name: string) => {
            const pkg = name === 'sass-embedded' ? 'sass' : name;
            const lang = pkg === 'sass' ? 'scss' : pkg;
            return `${match} — para <style lang="${lang}"> instala el preprocesador: pnpm add -D ${pkg}`;
        },
    );
}

export const getVueHMRCacheStats = () => {
    return hmrInjectionCache.getStats();
};

export const clearVueHMRCache = () => {
    hmrInjectionCache.clear();
};

export const cleanExpiredVueHMRCache = () => {
    hmrInjectionCache.cleanExpired();
};
