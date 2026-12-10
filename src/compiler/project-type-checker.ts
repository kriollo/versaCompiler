/**
 * Verificación de tipos de todo el proyecto, igual que vue-tsc: un programa de TypeScript con el tsconfig del
 * proyecto donde los .vue entran como archivos reales (@vue/language-core genera su código virtual y
 * @volar/typescript devuelve los errores con la posición del .vue). Así se revisan los templates, los macros
 * (defineModel, defineProps…) y los imports se resuelven de verdad.
 *
 * El programa se reconstruye (reutilizando el anterior) solo cuando cambia algún archivo del proyecto.
 */
import { statSync } from 'node:fs';
import path from 'node:path';
import { cwd } from 'node:process';

import { proxyCreateProgram } from '@volar/typescript';
import * as vue from '@vue/language-core';
import * as ts from 'typescript';

interface State {
    configPath: string;
    configMtime: number;
    createProgram: typeof ts.createProgram;
    parsed: ts.ParsedCommandLine;
    host: ts.CompilerHost;
    program: ts.Program;
    /** mtime de cada archivo del proyecto (fuera de node_modules) con el que se armó el programa */
    mtimes: Map<string, number>;
    /** Archivos pedidos fuera del include del tsconfig: se agregan como raíz (como hace el editor) */
    extra: Set<string>;
}

let state: State | null = null;

const mtime = (file: string): number => {
    try {
        return statSync(file).mtimeMs;
    } catch {
        return -1;
    }
};

function parseConfig(configPath: string) {
    const vueOptions = vue.createParsedCommandLine(
        ts,
        ts.sys,
        configPath,
    ).vueOptions;
    const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
    if (error) {
        throw new Error(
            ts.flattenDiagnosticMessageText(error.messageText, '\n'),
        );
    }
    const parsed = ts.parseJsonConfigFileContent(
        config,
        ts.sys,
        path.dirname(configPath),
        undefined,
        configPath,
        undefined,
        vue.getAllExtensions(vueOptions).map(ext => ({
            extension: ext.slice(1),
            isMixedContent: true,
            scriptKind: ts.ScriptKind.Deferred,
        })),
    );
    // Opción interna que usa tsserver: admite los .vue como archivos raíz (sin ella, TS6054)
    (parsed.options as Record<string, unknown>).allowNonTsExtensions = true;
    // Solo se verifica: nunca escribir nada
    parsed.options.noEmit = true;
    parsed.options.incremental = false;
    delete parsed.options.tsBuildInfoFile;
    return { parsed, vueOptions };
}

function snapshot(program: ts.Program): Map<string, number> {
    const mtimes = new Map<string, number>();
    for (const sf of program.getSourceFiles()) {
        if (!sf.fileName.includes('/node_modules/')) {
            mtimes.set(sf.fileName, mtime(sf.fileName));
        }
    }
    return mtimes;
}

function build(
    configPath: string,
    old?: State,
    extra: Set<string> = old?.extra ?? new Set(),
): State {
    const { parsed, vueOptions } = parseConfig(configPath);
    const createProgram =
        old?.createProgram ??
        proxyCreateProgram(ts, ts.createProgram, (tsInstance, options) => ({
            languagePlugins: [
                vue.createVueLanguagePlugin<string>(
                    tsInstance,
                    options.options,
                    vueOptions,
                    id => id,
                ),
            ],
        }));
    const host = ts.createCompilerHost(parsed.options);
    const program = createProgram({
        rootNames: [...new Set([...parsed.fileNames, ...extra])],
        options: parsed.options,
        host,
        oldProgram: old?.program,
    });
    return {
        configPath,
        configMtime: mtime(configPath),
        createProgram,
        parsed,
        host,
        program,
        mtimes: snapshot(program),
        extra,
    };
}

function cambiado(s: State): boolean {
    if (mtime(s.configPath) !== s.configMtime) return true;
    for (const [file, prev] of s.mtimes) {
        if (mtime(file) !== prev) return true;
    }
    return false;
}

/** El programa al día, o null si el proyecto no tiene tsconfig.json. */
function getProgram(): ts.Program | null {
    const configPath = path.join(cwd(), 'tsconfig.json').replace(/\\/g, '/');
    if (mtime(configPath) < 0) return null;
    if (!state || state.configPath !== configPath) {
        state = build(configPath);
    } else if (cambiado(state)) {
        // tsconfig cambiado: opciones nuevas (y plugin de Vue nuevo); si no, se reutiliza el programa anterior
        state = build(
            configPath,
            mtime(configPath) === state.configMtime ? state : undefined,
        );
    }
    return state.program;
}

/**
 * Errores de tipos de `fileName` (.ts, .vue, o .js con checkJs) dentro del programa del proyecto; un archivo
 * fuera del `include` entra como raíz extra. `null` solo si el proyecto no tiene tsconfig.json.
 */
export function checkProjectFile(fileName: string): ts.Diagnostic[] | null {
    let program = getProgram();
    if (!program || !state) return null;
    const file = path.resolve(fileName).replace(/\\/g, '/');
    let sourceFile = program.getSourceFile(file);
    if (!sourceFile) {
        // Archivo nuevo o fuera del include: entra como raíz y se rearma el programa (reutilizando el anterior)
        state = build(state.configPath, state, new Set([...state.extra, file]));
        program = state.program;
        sourceFile = program.getSourceFile(file);
    }
    if (!sourceFile) return null;
    return [
        ...program.getSyntacticDiagnostics(sourceFile),
        ...program.getSemanticDiagnostics(sourceFile),
    ].filter(d => d.category === ts.DiagnosticCategory.Error);
}

/** Para tests: olvidar el programa (otro proyecto u otro tsconfig). */
export function resetProjectTypeChecker(): void {
    state = null;
}
