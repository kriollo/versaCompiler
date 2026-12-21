import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve as resolvePath } from 'node:path';

export interface RunBinResult {
    stdout: string;
    stderr: string;
    exitCode: number;
}

/** ¿Es un script de Node (`.js/.mjs/.cjs` o shebang `node`)? En Windows no se puede ejecutar directo. */
function isNodeScript(bin: string): boolean {
    if (/\.[cm]?js$/i.test(bin)) return true;
    try {
        return /^#!.*\bnode\b/.test(readFileSync(bin, 'utf-8').slice(0, 100));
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
 * Ejecuta un binario y resuelve siempre (no rechaza por código de salida distinto de 0).
 * Los scripts de Node se lanzan con el mismo `node` que corre el compilador.
 */
export function runBin(command: string, args: string[]): Promise<RunBinResult> {
    const bin =
        process.platform === 'win32' && !isNodeScript(command)
            ? resolveCmdShim(command)
            : command;
    const [file, argv] = isNodeScript(bin)
        ? [process.execPath, [bin, ...args]]
        : [bin, args];
    return new Promise(resolve => {
        execFile(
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
                    exitCode: error ? (typeof code === 'number' ? code : 1) : 0,
                });
            },
        );
    });
}
