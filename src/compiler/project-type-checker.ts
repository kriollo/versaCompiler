/**
 * Verificación de tipos de todo el proyecto (-t), como vue-tsc. La hace un worker (type-check-worker.cjs) para no
 * bloquear la compilación: mientras TypeScript revisa, el pipeline sigue compilando. Es incremental entre
 * corridas (node_modules/.cache/versacompiler/). Más workers no ayudan: cada uno vuelve a revisar los tipos
 * compartidos del proyecto (medido en versaBOT: 1 → 9,8 s, 4 → 10,2 s con el doble de memoria).
 */
import { cwd, env } from 'node:process';
import { Worker } from 'node:worker_threads';

/** Error de tipos serializable: línea y columna 1-indexed del archivo fuente (.vue incluido). */
export interface TypeCheckDiagnostic {
    code: number;
    message: string;
    line?: number;
    column?: number;
}

type Pendiente = { resolve: (v: any) => void; reject: (e: Error) => void };

let worker: Worker | null = null;
let siguienteId = 0;
const pendientes = new Map<number, Pendiente>();

function obtenerWorker(): Worker {
    if (worker) return worker;
    const w = new Worker(new URL('./type-check-worker.cjs', import.meta.url), {
        workerData: { cwd: cwd() },
    });
    w.unref(); // no mantiene vivo el proceso (API, --all)
    w.on('message', ({ id, result, error }) => {
        const p = pendientes.get(id);
        if (!p) return;
        pendientes.delete(id);
        if (error) p.reject(new Error(error));
        else p.resolve(result);
    });
    w.on('error', (err: unknown) => {
        const error = err instanceof Error ? err : new Error(String(err));
        for (const p of pendientes.values()) p.reject(error);
        pendientes.clear();
        worker = null;
    });
    worker = w;
    return w;
}

function enviar<T>(mensaje: Record<string, unknown>): Promise<T> {
    const id = siguienteId++;
    return new Promise<T>((resolve, reject) => {
        pendientes.set(id, { resolve, reject });
        obtenerWorker().postMessage({ id, ...mensaje });
    });
}

let todo: Promise<Map<string, TypeCheckDiagnostic[]> | null> | null = null;

/**
 * Arranca el chequeo en paralelo con la compilación: en --all revisa el programa completo (incremental; el
 * resultado se pide con checkWholeProject al terminar de compilar); si no, solo arma el programa.
 */
export function warmUpTypeChecker(): void {
    if (env.isALL === 'true') {
        todo = enviar<[string, TypeCheckDiagnostic[]][] | null>({
            type: 'todo',
        }).then(r => (r ? new Map(r) : null));
        todo.catch(() => {});
    } else {
        enviar({ type: 'warmup' }).catch(() => {});
    }
}

/** --all: errores de tipos de todo el proyecto por archivo (null sin tsconfig.json). */
export function checkWholeProject(): Promise<Map<
    string,
    TypeCheckDiagnostic[]
> | null> {
    todo ??= enviar<[string, TypeCheckDiagnostic[]][] | null>({
        type: 'todo',
    }).then(r => (r ? new Map(r) : null));
    return todo;
}

/**
 * Errores de tipos de `fileName` (.ts, .vue, o .js con checkJs) dentro del programa del proyecto; un archivo
 * fuera del `include` entra como raíz extra. `null` solo si el proyecto no tiene tsconfig.json.
 */
export function checkProjectFile(
    fileName: string,
): Promise<TypeCheckDiagnostic[] | null> {
    return enviar({ type: 'check', file: fileName });
}

/** Cierra el worker: el próximo chequeo arma el programa de nuevo (otro proyecto u otro tsconfig, tests). */
export async function resetProjectTypeChecker(): Promise<void> {
    const actual = worker;
    worker = null;
    todo = null;
    for (const p of pendientes.values()) p.reject(new Error('reset'));
    pendientes.clear();
    if (!actual) return;
    // Primero cierra el proceso de TypeScript (terminate() no lo mata); máximo 2 s
    const id = siguienteId++;
    const cerrado = new Promise<void>(resolve => {
        pendientes.set(id, { resolve, reject: () => resolve() });
        actual.postMessage({ id, type: 'close' });
    });
    await Promise.race([
        cerrado,
        new Promise(resolve => setTimeout(resolve, 2000).unref()),
    ]);
    pendientes.delete(id);
    await actual.terminate();
}
