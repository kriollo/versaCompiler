/**
 * Worker del chequeo de tipos (-t), como vue-tsc, sobre TypeScript 7.1 (compilador nativo en Go, paquete
 * `typescript`). Los .vue los transforma @vue/content-mapper, el content mapper oficial de Vue: TypeScript los
 * chequea como archivos propios y devuelve los errores con la posición del .vue.
 *
 * El tsconfig del proyecto no se toca: el worker escribe en node_modules/.cache/versacompiler/ un tsconfig que lo
 * extiende y agrega el content mapper (y los archivos fuera del `include` que se revisaron, como hace el editor).
 * TypeScript resuelve el mapper por nombre de paquete desde la carpeta de ese tsconfig, y el mapper busca ahí
 * `typescript` 7.1: por eso la caché lleva symlinks a los paquetes de versaCompiler (con pnpm no se ven desde la
 * raíz del proyecto).
 *
 * - --all: `todo` revisa el programa completo apenas arranca (en paralelo con la compilación).
 * - --watch / archivo suelto: se revisa archivo por archivo sobre un snapshot incremental de TypeScript.
 *
 * CommonJS con require: se copia tal cual a dist/ y funciona igual desde src (tsx, vitest).
 */
const {
    mkdirSync,
    realpathSync,
    rmSync,
    statSync,
    symlinkSync,
    writeFileSync,
} = require('node:fs');
const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');

const { API, flattenDiagnosticMessage } = require('typescript/sync');

const port = parentPort;
if (!port) {
    throw new Error('type-check-worker.cjs debe ejecutarse como worker thread');
}

const cwd = workerData?.cwd ?? process.cwd();
const cache = path.join(cwd, 'node_modules', '.cache', 'versacompiler');
const wrapperPath = path.join(cache, 'tsconfig.typecheck.json');
const ERROR = 1; // DiagnosticCategory.Error

/**
 * @typedef {Object} CheckState
 * @property {any} api
 * @property {string} configPath
 * @property {number} configMtime
 * @property {any} snapshot
 * @property {any} project
 * @property {Set<string>} extra
 * @property {Map<string, any[]>|null} todos
 * @property {boolean} [configAvisada]
 */
/** @type {CheckState|null} */
let state = null;

const mtime = file => {
    try {
        return statSync(file).mtimeMs;
    } catch {
        return -1;
    }
};

const norm = file => path.resolve(cwd, file).replace(/\\/g, '/');

/** Deja `cache/node_modules/<nombre>` apuntando al paquete `<paquete>` de versaCompiler. */
function enlazar(nombre, paquete) {
    const destino = path.dirname(require.resolve(`${paquete}/package.json`));
    const link = path.join(cache, 'node_modules', nombre);
    try {
        if (realpathSync(link) === realpathSync(destino)) return;
    } catch {
        // no existía o estaba roto
    }
    // rmSync y no unlinkSync: un symlink roto hace fallar realpathSync, y
    // además la caché puede tener un directorio real de una corrida vieja.
    rmSync(link, { recursive: true, force: true });
    mkdirSync(path.dirname(link), { recursive: true });
    symlinkSync(destino, link, 'junction'); // junction: en Windows no pide permisos de administrador
}

function escribirWrapper(api, configPath, extra) {
    const { config, error } = api.readConfigFile(configPath);
    if (error) throw new Error(flattenDiagnosticMessage(error, '\n'));
    const raw = config ?? {};
    // Solo se chequea (nunca se emite): sin outDir. Con outDir, TS 7.1 RC + el mapper reportan TS18125 en cada .vue
    // ("module format does not match declaration output") cuando outDir ya tiene salida compilada.
    const wrapper = { extends: configPath, compilerOptions: { outDir: null } };
    // `files` en el tsconfig que extiende no borra el `include` heredado; sin include, el default es todo el proyecto
    if (extra.size) {
        wrapper.files = [...extra];
        if (!raw.include && !raw.files) wrapper.include = [`${cwd}/**/*`];
    }
    // Si el proyecto ya declara sus content mappers, se heredan tal cual
    if (!raw.contentMappers) {
        // El mapper no lee `vueCompilerOptions`: van en sus `options`. `strictTemplates` se eliminó en la v4 (el
        // template sigue la configuración de TypeScript) y dejarlo es un error que deja el proyecto sin revisar.
        const { strictTemplates: _, ...options } = raw.vueCompilerOptions ?? {};
        wrapper.contentMappers = [
            {
                package: '@vue/content-mapper',
                extensions: ['.vue'],
                options,
            },
        ];
    }
    mkdirSync(cache, { recursive: true });
    enlazar('typescript', 'typescript');
    enlazar('@vue/content-mapper', '@vue/content-mapper');
    writeFileSync(wrapperPath, JSON.stringify(wrapper, null, 2));
}

function abrir(configPath, extra = new Set()) {
    // Una raíz extra que ya no existe sería TS6053 en el `files` del envoltorio
    extra = new Set([...extra].filter(f => mtime(f) >= 0));
    const api = new API({ cwd, runExternalCode: true });
    escribirWrapper(api, configPath, extra);
    const snapshot = api.createSnapshot({ openProjects: [wrapperPath] });
    return {
        api,
        configPath,
        configMtime: mtime(configPath),
        snapshot,
        project: snapshot.getConfiguredProject(wrapperPath),
        extra,
        todos: null,
    };
}

function cerrar(s) {
    try {
        s.api.close();
    } catch {
        // el proceso de TypeScript ya terminó
    }
}

/** Nuevo snapshot sobre el anterior (TypeScript reutiliza lo que no cambió). */
function actualizar(s, fileNotifications) {
    const snapshot = s.snapshot.update({
        fileNotifications,
        ensurePrograms: true, // sin esto las notificaciones solo marcan el proyecto como sucio
    });
    s.snapshot.dispose?.();
    s.snapshot = snapshot;
    s.project = snapshot.getConfiguredProject(wrapperPath);
    s.todos = null;
}

function getState() {
    const configPath = norm('tsconfig.json');
    if (mtime(configPath) < 0) return null;
    if (state && mtime(configPath) !== state.configMtime) {
        // tsconfig cambiado: opciones nuevas, se abre de cero
        cerrar(state);
        state = null;
    }
    state ??= abrir(configPath);
    return state;
}

/**
 * JS de terceros (vendor copiado o node_modules): sus errores de tipos no son
 * accionables para el usuario y pueden ser cientos en un bundle minificado.
 * Solo JS: un .ts/.vue propio dentro de vendor/ se sigue revisando.
 */
function esTercero(fileName) {
    const p = String(fileName ?? '').replace(/\\/g, '/');
    if (!/\.(js|mjs|cjs)$/i.test(p)) return false;
    return p.includes('/node_modules/') || p.includes('/vendor/');
}

function serializar(d) {
    return {
        code: d.code,
        message: flattenDiagnosticMessage(d, '\n'),
        line: d.startPosition ? d.startPosition.line + 1 : undefined,
        column: d.startPosition ? d.startPosition.character + 1 : undefined,
    };
}

function errores(program, file) {
    return [
        ...program.getSyntacticDiagnostics(file),
        ...program.getSemanticDiagnostics(file),
    ].filter(d => d.category === ERROR);
}

/**
 * Errores de configuración (opciones que TS 7 eliminó, opciones del mapper…), una sola vez por proyecto abierto: van
 * como errores del tsconfig.json sin cortar el chequeo de los archivos.
 */
function erroresDeConfig(s) {
    if (s.configAvisada) return [];
    s.configAvisada = true;
    const rel = path.relative(cwd, s.configPath);
    return s.project.program
        .getProgramDiagnostics()
        .filter(d => d.category === ERROR)
        .map(d => ({
            code: d.code,
            message: `${rel}: ${flattenDiagnosticMessage(d, '\n')}`,
        }));
}

/** Revisa el programa completo y deja los errores por archivo para responder cada consulta. */
function revisarTodo() {
    const s = getState();
    if (!s) return null;
    const todos = new Map();
    const config = erroresDeConfig(s);
    if (config.length) todos.set(s.configPath, config);
    for (const d of errores(s.project.program)) {
        if (!d.fileName || esTercero(d.fileName)) continue;
        const lista = todos.get(d.fileName) ?? [];
        lista.push(serializar(d));
        todos.set(d.fileName, lista);
    }
    s.todos = todos;
    return [...todos];
}

/** Errores de tipos de `fileName`, serializables (línea y columna 1-indexed del archivo fuente). null sin tsconfig. */
function check(fileName) {
    const s = getState();
    if (!s) return null;
    const file = norm(fileName);
    if (s.todos && s.project.program.getSourceFile(file)) {
        return s.todos.get(file) ?? [];
    }
    // Se revisa porque cambió (watch): TypeScript relee lo invalidado y reutiliza el resto del programa.
    // ponytail: invalidateAll relee todo el proyecto en cada cambio; pasar los archivos exactos desde el watcher si
    // se nota en proyectos grandes.
    actualizar(s, { invalidateAll: true });
    let current = s;
    if (!current.project.program.getSourceFile(file)) {
        // Archivo nuevo o fuera del include: entra como raíz extra
        // (el tsconfig envoltorio cambia y, con content mappers, el snapshot no lo relee: se abre de cero)
        cerrar(current);
        current = abrir(current.configPath, new Set([...current.extra, file]));
        state = current;
    }
    if (!current.project.program.getSourceFile(file)) return null;
    return [
        ...erroresDeConfig(current),
        ...(esTercero(file)
            ? []
            : errores(current.project.program, file).map(serializar)),
    ];
}

port.on('message', ({ id, type, file }) => {
    try {
        if (type === 'close') {
            // Cierra el proceso de TypeScript: terminar el worker no lo mata, y en Windows su cwd
            // deja bloqueada la carpeta del proyecto
            if (state) cerrar(state);
            state = null;
            port.postMessage({ id, result: null });
        } else if (type === 'todo') {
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
