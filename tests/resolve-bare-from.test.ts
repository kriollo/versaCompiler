import {
    mkdirSync,
    mkdtempSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { resolveBareFrom } from '../src/utils/module-resolver';

// Estructura de pnpm: node_modules/router → .pnpm/router@1/node_modules/router, y su dependencia `diag` solo está en
// .pnpm/router@1/node_modules/diag (no en la raíz)
describe('resolveBareFrom - dependencias transitivas con pnpm', () => {
    const originalCwd = process.cwd();
    let dir: string;

    const pkg = (
        base: string,
        name: string,
        json: Record<string, unknown>,
        files: Record<string, string>,
    ) => {
        mkdirSync(path.join(base, name), { recursive: true });
        writeFileSync(
            path.join(base, name, 'package.json'),
            JSON.stringify({ name, ...json }),
        );
        for (const [f, c] of Object.entries(files)) {
            mkdirSync(path.dirname(path.join(base, name, f)), {
                recursive: true,
            });
            writeFileSync(path.join(base, name, f), c);
        }
    };

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-pnpm-'));
        process.chdir(dir);
        const store = path.join(dir, 'node_modules/.pnpm');
        pkg(
            path.join(store, 'diag@2/node_modules'),
            'diag',
            { module: 'dist/index.mjs' },
            { 'dist/index.mjs': 'export const d = 1;' },
        );
        pkg(
            path.join(store, 'router@1/node_modules'),
            'router',
            { module: 'dist/router.js' },
            {
                'dist/router.js': "import { d } from 'diag';",
            },
        );
        // junction, como pnpm en Windows: sin administrador ni Modo de desarrollador (EPERM)
        symlinkSync(
            '../../diag@2/node_modules/diag',
            path.join(store, 'router@1/node_modules/diag'),
            'junction',
        );
        symlinkSync(
            '.pnpm/router@1/node_modules/router',
            path.join(dir, 'node_modules/router'),
            'junction',
        );
    });

    afterEach(() => {
        process.chdir(originalCwd);
        rmSync(dir, { recursive: true, force: true });
    });

    it('resuelve la dependencia desde la ruta real del paquete que la importa', () => {
        const importer = path.join(dir, 'node_modules/router/dist/router.js');
        expect(resolveBareFrom('diag', importer)).toBe(
            '/node_modules/.pnpm/router@1/node_modules/diag/dist/index.mjs',
        );
    });

    it('null si el paquete no existe en ningún node_modules hacia arriba', () => {
        const importer = path.join(dir, 'node_modules/router/dist/router.js');
        expect(resolveBareFrom('no-existe', importer)).toBeNull();
    });
});
