import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';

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
 * Ejecuta un binario y resuelve siempre (no rechaza por código de salida distinto de 0).
 * Los scripts de Node se lanzan con el mismo `node` que corre el compilador.
 */
export function runBin(bin: string, args: string[]): Promise<RunBinResult> {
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
