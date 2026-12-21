import {
    chmodSync,
    readFileSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it, vi } from 'vitest';

// Espía readFileSync para comprobar que runBin no carga binarios enteros en memoria.
vi.mock('node:fs', async importOriginal => {
    const fs = await importOriginal<typeof import('node:fs')>();
    return { ...fs, readFileSync: vi.fn(fs.readFileSync) };
});

import { getPort } from '../src/servicios/browserSync';
import { resolveCmdShim, runBin } from '../src/utils/run-bin';

const dir = mkdtempSync(join(tmpdir(), 'versa-runbin-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('runBin (reemplazo de execa)', () => {
    it('ejecuta un script con shebang node (como bin/oxlint) y quita el salto final', async () => {
        const bin = join(dir, 'tool');
        writeFileSync(
            bin,
            '#!/usr/bin/env node\nconsole.log(process.argv.slice(2).join("|"));\n',
        );
        chmodSync(bin, 0o755);
        expect(await runBin(bin, ['a b', '--x'])).toEqual({
            stdout: 'a b|--x',
            stderr: '',
            exitCode: 0,
        });
    });

    it('no rechaza con código distinto de 0: devuelve stdout, stderr y el código', async () => {
        const bin = join(dir, 'fail.mjs');
        writeFileSync(
            bin,
            'console.log("{}"); console.error("malo"); process.exit(3);\n',
        );
        expect(await runBin(bin, [])).toEqual({
            stdout: '{}',
            stderr: 'malo',
            exitCode: 3,
        });
    });

    it('no lee el binario entero para detectar el shebang (binarios nativos grandes)', async () => {
        const bin = join(dir, 'nativo');
        writeFileSync(bin, Buffer.alloc(1024 * 1024));
        chmodSync(bin, 0o755);
        vi.mocked(readFileSync).mockClear();
        await runBin(bin, []);
        expect(
            vi.mocked(readFileSync).mock.calls.map(([f]) => f),
        ).not.toContain(bin);
    });

    it('no rechaza si el spawn falla en el acto (ENOEXEC en macOS, ruta inválida)', async () => {
        const r = await runBin('ruta\0invalida', []);
        expect(r.exitCode).toBe(1);
        expect(r.stderr).not.toBe('');
    });

    it('binario inexistente: exitCode 1 y el error en stderr', async () => {
        const r = await runBin(join(dir, 'no-existe'), []);
        expect(r.exitCode).toBe(1);
        expect(r.stderr).toMatch(/ENOENT/);
    });
});

describe('pipes heredados por otro proceso', () => {
    it('resuelve con la salida completa al terminar el binario, sin esperar al proceso que los retiene', async () => {
        const bin = join(dir, 'hereda.mjs');
        writeFileSync(
            bin,
            `import { spawn } from 'node:child_process';
spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], { stdio: 'inherit', detached: true }).unref();
process.stdout.write('x'.repeat(1_000_000), () => process.exit(3));
`,
        );
        const start = Date.now();
        const result = await runBin(bin, []);
        expect(Date.now() - start).toBeLessThan(6000);
        expect(result.stdout).toHaveLength(1_000_000);
        expect(result.exitCode).toBe(3);
    }, 15_000);
});

describe('shims .cmd de node_modules/.bin (Windows)', () => {
    const binDir = join(dir, 'node_modules', '.bin');
    const cli = join(dir, 'node_modules', '@x', 'cli', 'index.mjs');
    mkdirSync(binDir, { recursive: true });
    mkdirSync(join(cli, '..'), { recursive: true });
    writeFileSync(cli, 'console.log(process.argv.slice(2).join("|"));\n');
    const shims = {
        pnpm: '@IF EXIST "%~dp0\\node.exe" (\r\n  "%~dp0\\node.exe"  "%~dp0\\..\\@x\\cli\\index.mjs" %*\r\n) ELSE (\r\n  node  "%~dp0\\..\\@x\\cli\\index.mjs" %*\r\n)\r\n',
        npm: '"%_prog%"  "%dp0%\\..\\@x\\cli\\index.mjs" %*\r\n',
    };

    for (const [manager, content] of Object.entries(shims)) {
        const bin = join(binDir, `tool-${manager}`);
        writeFileSync(bin, '#!/bin/sh\nexec node "$basedir/x" "$@"\n');
        writeFileSync(`${bin}.cmd`, content);

        it(`${manager}: resuelve el archivo al que apunta el shim`, () => {
            expect(resolveCmdShim(bin)).toBe(cli);
            expect(resolveCmdShim(`${bin}.cmd`)).toBe(cli);
        });

        it.runIf(process.platform === 'win32')(
            `${manager}: runBin ejecuta el shim sin ENOENT`,
            async () => {
                expect(await runBin(bin, ['a b', '--x'])).toEqual({
                    stdout: 'a b|--x',
                    stderr: '',
                    exitCode: 0,
                });
            },
        );
    }

    it('sin shim devuelve la ruta sin cambios', () => {
        expect(resolveCmdShim(join(dir, 'nada'))).toBe(join(dir, 'nada'));
    });
});

describe('getPort (reemplazo de get-port)', () => {
    it('devuelve el puerto pedido si está libre y otro si está ocupado', async () => {
        const free = await getPort(0);
        expect(await getPort(free)).toBe(free);
        const busy = createServer();
        await new Promise<void>(r => busy.listen(free, () => r()));
        try {
            const other = await getPort(free);
            expect(other).not.toBe(free);
            expect(other).toBeGreaterThan(0);
        } finally {
            busy.close();
        }
    });
});
