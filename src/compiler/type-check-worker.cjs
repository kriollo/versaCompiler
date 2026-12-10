/**
 * Worker del chequeo de tipos (-t), como vue-tsc: un programa de TypeScript con el tsconfig del proyecto donde los
 * .vue entran como archivos reales (@vue/language-core genera su código virtual y @volar/typescript devuelve los
 * errores con la posición del .vue). Corre en un hilo aparte para no bloquear la compilación.
 *
 * Incremental, como `tsc --incremental`: el estado queda en node_modules/.cache/versacompiler/ y en la corrida
 * siguiente solo se revisan los archivos afectados por lo que cambió (sin cambios: milisegundos).
 * - --all: `todo` revisa el programa completo apenas arranca (en paralelo con la compilación) y cada archivo se
 *   responde desde ese resultado.
 * - --watch / archivo suelto: se revisa archivo por archivo; el programa se reconstruye (reutilizando el anterior)
 *   solo cuando cambia algún archivo del proyecto.
 * Un archivo nuevo o fuera del `include` entra como raíz extra (como hace el editor).
 *
 * CommonJS con require: se copia tal cual a dist/ y funciona igual desde src (tsx, vitest).
 */
const { createHash } = require('node:crypto');
const { mkdirSync, statSync } = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');

const ts = require('typescript');
const { proxyCreateProgram } = require('@volar/typescript');
const vue = require('@vue/language-core');

const port = parentPort;
if (!port) {
    throw new Error('type-check-worker.cjs debe ejecutarse como worker thread');
}

const cwd = workerData?.cwd ?? process.cwd();
let state = null;

const mtime = file => {
    try {
        return statSync(file).mtimeMs;
    } catch {
        return -1;
    }
};

const versionDe = paquete => {
    try {
        return require(`${paquete}/package.json`).version;
    } catch {
        return '?';
    }
};

function parseConfig(configPath) {
    const { vueOptions } = vue.createParsedCommandLine(ts, ts.sys, configPath);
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
    const options = parsed.options;
    // Opción interna que usa tsserver: admite los .vue como archivos raíz (sin ella, TS6054)
    options.allowNonTsExtensions = true;
    // Solo se verifica; el estado incremental es propio (el del proyecto puede ser de otra herramienta). Va con un
    // hash de las herramientas de Vue y sus opciones: TypeScript ya descarta el estado si cambia su versión.
    options.noEmit = true;
    options.incremental = true;
    const huella = createHash('sha256')
        .update(
            JSON.stringify([
                versionDe('@vue/language-core'),
                versionDe('@volar/typescript'),
                vueOptions,
            ]),
        )
        .digest('hex')
        .slice(0, 12);
    const cache = path.join(cwd, 'node_modules', '.cache', 'versacompiler');
    options.tsBuildInfoFile = path.join(
        cache,
        `typecheck-${huella}.tsbuildinfo`,
    );
    return { parsed, vueOptions, cache };
}

function snapshot(program) {
    const mtimes = new Map();
    for (const sf of program.getSourceFiles()) {
        if (!sf.fileName.includes('/node_modules/')) {
            mtimes.set(sf.fileName, mtime(sf.fileName));
        }
    }
    return mtimes;
}

function leerEstadoAnterior(options) {
    try {
        return ts.readBuilderProgram(options, {
            useCaseSensitiveFileNames: () => ts.sys.useCaseSensitiveFileNames,
            getCurrentDirectory: () => cwd,
            readFile: ts.sys.readFile,
        });
    } catch {
        return undefined; // estado corrupto o de otra versión: se revisa todo
    }
}

function build(configPath, old, extra = old?.extra ?? new Set()) {
    const { parsed, vueOptions, cache } = parseConfig(configPath);
    const createProgram =
        old?.createProgram ??
        proxyCreateProgram(ts, ts.createProgram, (tsInstance, options) => ({
            languagePlugins: [
                vue.createVueLanguagePlugin(
                    tsInstance,
                    options.options,
                    vueOptions,
                    id => id,
                ),
            ],
        }));
    // Host incremental: cada archivo con su versión (hash), que es lo que el builder compara entre corridas
    const host = ts.createIncrementalCompilerHost(parsed.options);
    const program = createProgram({
        rootNames: [...new Set([...parsed.fileNames, ...extra])],
        options: parsed.options,
        host,
        oldProgram: old?.program,
    });
    const builder = ts.createEmitAndSemanticDiagnosticsBuilderProgram(
        program,
        host,
        old?.builder ?? leerEstadoAnterior(parsed.options),
    );
    return {
        configPath,
        configMtime: mtime(configPath),
        createProgram,
        program,
        builder,
        cache,
        mtimes: snapshot(program),
        extra,
        todos: null,
    };
}

/** Guarda el estado incremental (con noEmit solo se escribe el .tsbuildinfo). */
function guardar(s) {
    try {
        mkdirSync(s.cache, { recursive: true });
        s.builder.emit();
    } catch {
        // sin caché la próxima corrida revisa todo; no es un error del proyecto
    }
}

function cambiado(s) {
    if (mtime(s.configPath) !== s.configMtime) return true;
    for (const [file, prev] of s.mtimes) {
        if (mtime(file) !== prev) return true;
    }
    return false;
}

function getState() {
    const configPath = path.join(cwd, 'tsconfig.json').replace(/\\/g, '/');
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
    return state;
}

function serializar(d) {
    const pos =
        d.file && d.start !== undefined
            ? d.file.getLineAndCharacterOfPosition(d.start)
            : undefined;
    return {
        code: d.code,
        message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
        line: pos ? pos.line + 1 : undefined,
        column: pos ? pos.character + 1 : undefined,
    };
}

const esError = d => d.category === ts.DiagnosticCategory.Error;

/** Revisa el programa completo (incremental) y deja los errores por archivo para responder cada consulta. */
function revisarTodo() {
    const s = getState();
    if (!s) return null;
    const todos = new Map();
    for (const d of [
        ...s.builder.getSyntacticDiagnostics(),
        ...s.builder.getSemanticDiagnostics(),
    ]) {
        if (!esError(d) || !d.file) continue;
        const lista = todos.get(d.file.fileName) ?? [];
        lista.push(serializar(d));
        todos.set(d.file.fileName, lista);
    }
    s.todos = todos;
    guardar(s);
    return [...todos];
}

/** Errores de tipos de `fileName`, serializables (línea y columna 1-indexed del archivo fuente). null sin tsconfig. */
function check(fileName) {
    let s = getState();
    if (!s) return null;
    const file = path.resolve(cwd, fileName).replace(/\\/g, '/');
    let sourceFile = s.program.getSourceFile(file);
    if (!sourceFile) {
        // Archivo nuevo o fuera del include: entra como raíz y se rearma el programa (reutilizando el anterior)
        state = build(s.configPath, s, new Set([...s.extra, file]));
        s = state;
        sourceFile = s.program.getSourceFile(file);
    }
    if (!sourceFile) return null;
    if (s.todos) return s.todos.get(sourceFile.fileName) ?? [];
    const errores = [
        ...s.builder.getSyntacticDiagnostics(sourceFile),
        ...s.builder.getSemanticDiagnostics(sourceFile),
    ]
        .filter(esError)
        .map(serializar);
    guardar(s);
    return errores;
}

port.on('message', ({ id, type, file }) => {
    try {
        if (type === 'todo') {
            port.postMessage({ id, result: revisarTodo() });
        } else if (type === 'warmup') {
            getState();
            port.postMessage({ id, result: null });
        } else {
            port.postMessage({ id, result: check(file) });
        }
    } catch (error) {
        port.postMessage({
            id,
            error: error instanceof Error ? error.message : String(error),
        });
    }
});
