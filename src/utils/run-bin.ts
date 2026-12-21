import { execFile, type ChildProcess } from 'node:child_process';
import {
    closeSync,
    existsSync,
    openSync,
    readFileSync,
    readSync,
} from 'node:fs';
import { delimiter, dirname, join, resolve as resolvePath } from 'node:path';

export interface RunBinResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

/** Primeros bytes del archivo: un binario nativo puede pesar cientos de MB y no hay que leerlo entero. */
function readHead(file: string, bytes = 100): string {
    const fd = openSync(file, 'r');
    try {
        const buffer = Buffer.alloc(bytes);
        return buffer.toString('utf-8', 0, readSync(fd, buffer, 0, bytes, 0));
    } finally {
        closeSync(fd);
    }
}

/** ¿Es un script de Node (`.js/.mjs/.cjs` o shebang `node`)? En Windows no se puede ejecutar directo. */
function isNodeScript(bin: string): boolean {
    if (/\.[cm]?js$/i.test(bin)) return true;
    try {
        return /^#!.*\bnode\b/.test(readHead(bin));
    } catch {
        return false;
    }
}

/**
 * Windows: `node_modules/.bin/x` es un script `sh` y el ejecutable real es el shim `x.cmd`, que
 * `execFile` no puede lanzar sin shell. Lee del shim (npm, pnpm, yarn) el archivo al que apunta.
 * Un nombre sin ruta (`oxlint`) se busca en el PATH. Si no hay shim, devuelve `bin` sin cambios.
 */
export function resolveCmdShim(bin: string): string {
    const name = /\.cmd$/i.test(bin) ? bin : `${bin}.cmd`;
    const candidates = /[\\/]/.test(bin)
        ? [name]
        : (process.env.PATH ?? '')
              .split(delimiter)
              .filter(Boolean)
              .map(dir => join(dir, name));
    const shim = candidates.find(file => existsSync(file));
    if (!shim) return bin;
    // pnpm: "%~dp0\..\pkg\cli.js" %*   npm: "%dp0%\..\pkg\cli.js" %*
    const target = /"%(?:~dp0|dp0%)\\?([^"]+)"\s+%\*/.exec(
        readFileSync(shim, 'utf-8'),
    )?.[1];
    return target
        ? resolvePath(dirname(shim), target.replaceAll('\\', '/'))
        : bin;
}

/**
 * `execFile` responde en `close`, que espera a que nadie tenga abiertos los pipes. En Windows, un proceso lanzado a la
 * vez desde otro hilo (el TypeScript de `-t`) puede heredarlos y `close` no llega nunca aunque el binario haya
 * terminado. Tras `exit` se leen los datos pendientes y, cuando deja de llegar salida, se cierran los pipes.
 */
function closePipesAfterExit(child: ChildProcess): void {
    const pipes = [child.stdout, child.stderr];
    let received = 0;
    for (const pipe of pipes) {
        pipe?.on('data', () => {
            received++;
        });
    }
    child.once('exit', () => {
        let seen = received;
        const timer = setInterval(() => {
            // setImmediate: deja que el event loop lea los pipes antes de decidir que no queda nada
            setImmediate(() => {
                if (received !== seen) {
                    seen = received;
                    return;
                }
                clearInterval(timer);
                for (const pipe of pipes) pipe?.destroy();
            });
        }, 50);
        child.once('close', () => clearInterval(timer));
    });
}

/**
 * Ejecuta un binario y resuelve siempre (no rechaza por código de salida distinto de 0).
 * Los scripts de Node se lanzan con el mismo `node` que corre el compilador.
 */
export function runBin(command: string, args: string[]): Promise<RunBinResult> {
    const commandIsNode = isNodeScript(command);
    const bin =
        process.platform === 'win32' && !commandIsNode
            ? resolveCmdShim(command)
            : command;
    const [file, argv] = (bin === command ? commandIsNode : isNodeScript(bin))
        ? [process.execPath, [bin, ...args]]
        : [bin, args];
    return new Promise(resolve => {
        try {
            const child = execFile(
                file,
                argv,
                {
                    encoding: 'utf8',
                    maxBuffer: 256 * 1024 * 1024,
                    windowsHide: true,
                },
                (error, stdout, stderr) => {
                    const code = (error as any)?.code;
                    resolve({
                        stdout: stdout.replace(/\r?\n$/, ''),
                        stderr:
                            stderr.replace(/\r?\n$/, '') ||
                            (error && typeof code !== 'number'
                                ? error.message
                                : ''),
                        exitCode: error
                            ? typeof code === 'number'
                                ? code
                                : 1
                            : 0,
                    });
                },
            );
            closePipesAfterExit(child);
        } catch (error) {
            // spawn puede fallar en el acto (ENOEXEC en macOS, argumentos inválidos): mismo contrato
            resolve({
                stdout: '',
                stderr: (error as Error).message,
                exitCode: 1,
            });
        }
    });
}
