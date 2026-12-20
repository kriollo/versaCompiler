import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { getPort } from '../src/servicios/browserSync';
import { runBin } from '../src/utils/run-bin';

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

    it('binario inexistente: exitCode 1 y el error en stderr', async () => {
        const r = await runBin(join(dir, 'no-existe'), []);
        expect(r.exitCode).toBe(1);
        expect(r.stderr).toMatch(/ENOENT/);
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
