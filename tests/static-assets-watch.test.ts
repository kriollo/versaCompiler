import {
    existsSync,
    mkdirSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { env } from 'node:process';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { initCompile } from '../src/compiler/compile';
import { importedFromOutput } from '../src/compiler/static-assets';

// En watch, un asset de src/ se copia (con su módulo .js) solo si algún módulo lo importa, igual que en --all
describe('static-assets en watch', () => {
    const dir = path.join(process.cwd(), 'temp', 'assets-watch');
    const src = path.join(dir, 'src');
    const dist = path.join(dir, 'public');
    const original = { source: env.PATH_SOURCE, dist: env.PATH_DIST };

    beforeAll(() => {
        rmSync(dir, { recursive: true, force: true });
        mkdirSync(src, { recursive: true });
        env.PATH_SOURCE = path.relative(process.cwd(), src);
        env.PATH_DIST = path.relative(process.cwd(), dist);
    });

    afterAll(() => {
        rmSync(dir, { recursive: true, force: true });
        if (original.source === undefined) delete env.PATH_SOURCE;
        else env.PATH_SOURCE = original.source;
        if (original.dist === undefined) delete env.PATH_DIST;
        else env.PATH_DIST = original.dist;
    });

    it('una imagen pegada en src/ sin importar no deja imagen.png ni imagen.png.js en la salida', async () => {
        const img = path.join(src, 'imagen.png');
        writeFileSync(img, Buffer.from([1]));
        const result = await initCompile(img, false, 'watch');
        expect(result.success).toBe(true);
        expect(result.action).toBe('skipped');
        expect(existsSync(path.join(dist, 'imagen.png'))).toBe(false);
        expect(existsSync(path.join(dist, 'imagen.png.js'))).toBe(false);
    });

    it('un .js suelto en la salida (el que dejaba el bug) no cuenta como import', async () => {
        const img = path.join(src, 'imagen.png');
        mkdirSync(dist, { recursive: true });
        writeFileSync(path.join(dist, 'imagen.png.js'), 'export default 1;\n');
        const result = await initCompile(img, false, 'watch');
        expect(result.action).toBe('skipped');
        expect(existsSync(path.join(dist, 'imagen.png'))).toBe(false);
        rmSync(path.join(dist, 'imagen.png.js'));
    });

    it('en una sesión nueva (sin grafo) basta con que un módulo compilado lo importe', async () => {
        mkdirSync(path.join(dist, 'vendor'), { recursive: true });
        writeFileSync(
            path.join(dist, 'vendor', 'lib.js'),
            "import './otra.png.js';\n",
        );
        expect(
            await importedFromOutput(path.join(dist, 'otra.png'), dist),
        ).toBe(false);
        writeFileSync(
            path.join(dist, 'mod.js'),
            "import u from './otra.png.js';\n",
        );
        expect(
            await importedFromOutput(path.join(dist, 'otra.png'), dist),
        ).toBe(true);
        rmSync(path.join(dist, 'mod.js'));
    });

    it('al importarla se emite, y después sus cambios se recopian', async () => {
        const img = path.join(src, 'imagen.png');
        const mod = path.join(src, 'usa.js');
        writeFileSync(
            mod,
            "import url from './imagen.png';\nexport default url;\n",
        );
        expect((await initCompile(mod, false, 'watch')).success).toBe(true);
        expect(existsSync(path.join(dist, 'imagen.png.js'))).toBe(true);

        writeFileSync(img, Buffer.from([2]));
        const result = await initCompile(img, false, 'watch');
        expect(result.action).toBe('extension');
        expect(readFileSync(path.join(dist, 'imagen.png'))).toEqual(
            Buffer.from([2]),
        );
    });
});
