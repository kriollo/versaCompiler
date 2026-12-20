import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, expect, it } from 'vitest';

import { resetProjectTypeChecker } from '../src/compiler/project-type-checker';
import { closeTypeScriptApi } from '../src/compiler/typescript-manager';
import { build } from '../src/index';

// Cache de compilación: por proyecto y sin tope de entradas (antes eran 200, al 80%: un proyecto
// de más de 160 archivos recompilaba siempre los que se desalojaban).
const FILES = 250;
const originalCwd = process.cwd();
let dir: string;

beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'versa-cache-'));
    mkdirSync(path.join(dir, 'src'));
    writeFileSync(
        path.join(dir, 'versacompile.config.ts'),
        "export default { compilerOptions: { sourceRoot: './src', outDir: './dist', pathsAlias: {} }, linter: [] };\n",
    );
    writeFileSync(
        path.join(dir, 'tsconfig.json'),
        '{ "compilerOptions": { "module": "esnext", "target": "esnext" } }\n',
    );
    for (let i = 0; i < FILES; i++) {
        writeFileSync(
            path.join(dir, 'src', `m${i}.ts`),
            `export const v${i}: number = ${i};\n`,
        );
    }
    process.chdir(dir);
});

afterAll(async () => {
    process.chdir(originalCwd);
    closeTypeScriptApi();
    await resetProjectTypeChecker();
    try {
        rmSync(dir, {
            recursive: true,
            force: true,
            maxRetries: 10,
            retryDelay: 200,
        });
    } catch {
        // Windows puede mantener bloqueada la carpeta temporal (EBUSY); queda en %TEMP%
    }
});

const mtimes = () =>
    Array.from(
        { length: FILES },
        (_, i) => statSync(path.join(dir, 'dist', `m${i}.js`)).mtimeMs,
    );

it('un segundo build sin cambios no reescribe ningún archivo, aunque sean más de 200', async () => {
    expect(await build()).toBe(true);
    const first = mtimes();
    await new Promise(r => setTimeout(r, 20)); // que una reescritura cambie el mtime
    expect(await build()).toBe(true);
    expect(mtimes()).toEqual(first);
}, 60_000);

it('el cache se guarda en el proyecto, no dentro del compilador', () => {
    expect(
        existsSync(
            path.join(
                dir,
                'node_modules/.cache/versacompiler/versacompile-cache.json',
            ),
        ),
    ).toBe(true);
});
