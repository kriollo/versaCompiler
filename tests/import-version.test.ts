import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveImportVersion } from '../src/compiler/import-version';
import { resetModuleResolutionOptimizer } from '../src/compiler/module-resolution-optimizer';
import { estandarizaCode } from '../src/compiler/transforms';

// Restaurar sin reemplazar process.env: `import { env } from 'node:process'` conserva el objeto original
function restoreEnv(original: NodeJS.ProcessEnv): void {
    for (const key of Object.keys(process.env)) {
        if (!(key in original)) delete process.env[key];
    }
    Object.assign(process.env, original);
}

const ALIAS_VITE_STYLE = JSON.stringify({ '@/*': ['src'], 'P@/*': ['public'] });

describe('estandarizaCode - build.importVersion', () => {
    const originalEnv = { ...process.env };

    beforeEach(() => {
        resetModuleResolutionOptimizer();
        process.env.PATH_ALIAS = ALIAS_VITE_STYLE;
        process.env.PATH_DIST = 'dist';
        process.env.VERBOSE = 'false';
        process.env.IMPORT_VERSION = 'abc';
    });

    afterEach(() => {
        resetModuleResolutionOptimizer();
        restoreEnv(originalEnv);
    });

    it('agrega ?v= al import estático con alias', async () => {
        const result = await estandarizaCode(`import m from '@/js/m';`, 'test.js');
        expect(result.code).toBe(`import m from '/dist/js/m.js?v=abc';`);
    });

    it('agrega ?v= al import relativo que ya trae .js', async () => {
        const result = await estandarizaCode(`import m from './m.js';`, 'test.js');
        expect(result.code).toBe(`import m from './m.js?v=abc';`);
    });

    it('agrega ?v= a los re-exports', async () => {
        const result = await estandarizaCode(`export { a } from '../m.js';`, 'test.js');
        expect(result.code).toBe(`export { a } from '../m.js?v=abc';`);
    });

    it('agrega ?v= al import dinámico con literal', async () => {
        const result = await estandarizaCode(`const m = await import('@/js/m');`, 'test.js');
        expect(result.code).toBe(`const m = await import('/dist/js/m.js?v=abc');`);
    });

    it('no toca el import dinámico con template literal (lleva su propio ?v=)', async () => {
        const code = 'const m = await import(`/public/${name}.js?v=${ver}`);';
        const result = await estandarizaCode(code, 'test.js');
        expect(result.code).toBe(code);
    });

    it('no versiona módulos externos (vendor): evita dos instancias de Vue', async () => {
        const result = await estandarizaCode(`import { ref } from 'vue';`, 'test.js');
        expect(result.error).toBeNull();
        expect(result.code).not.toContain('?v=abc');
    });

    it('en --prod, vue resuelto a vendor queda sin ?v=', async () => {
        process.env.isPROD = 'true';
        const result = await estandarizaCode(`import { ref } from 'vue';`, 'test.js');
        expect(result.error).toBeNull();
        expect(result.code).toMatch(/from '\/[^']*vue[^']*\.js'/);
        expect(result.code).not.toContain('?v=');
    });

    it('respeta un query existente sin agregar ?v=', async () => {
        const result = await estandarizaCode(`import css from './x.css.js?inline';`, 'test.js');
        expect(result.code).toBe(`import css from './x.css.js?inline';`);
    });

    it('sin IMPORT_VERSION el resultado es el de siempre', async () => {
        delete process.env.IMPORT_VERSION;
        const result = await estandarizaCode(
            `import m from '@/js/m';\nimport n from './n.js';`,
            'test.js',
        );
        expect(result.code).toBe(`import m from '/dist/js/m.js';\nimport n from './n.js';`);
    });
});

describe('resolveImportVersion', () => {
    let cacheDir: string;

    beforeEach(() => {
        cacheDir = mkdtempSync(join(tmpdir(), 'vc-import-version-'));
    });

    afterEach(() => {
        rmSync(cacheDir, { recursive: true, force: true });
    });

    it('desactivado: no versiona ni escribe nada', () => {
        expect(resolveImportVersion({ enabled: false, fullBuild: true, cacheDir })).toBe('');
        expect(existsSync(join(cacheDir, 'import-version'))).toBe(false);
    });

    it('compilación completa: genera un id nuevo y lo guarda', () => {
        writeFileSync(join(cacheDir, 'import-version'), 'viejo');
        const id = resolveImportVersion({ enabled: true, fullBuild: true, cacheDir });
        expect(id).toMatch(/^[a-z0-9]+$/);
        expect(id).not.toBe('viejo');
        expect(readFileSync(join(cacheDir, 'import-version'), 'utf-8')).toBe(id);
    });

    it('watch o archivo suelto: reutiliza el id del último --all (no mezcla versiones)', () => {
        writeFileSync(join(cacheDir, 'import-version'), 'k3x9');
        expect(resolveImportVersion({ enabled: true, fullBuild: false, cacheDir })).toBe('k3x9');
    });

    it('watch sin un --all previo: no versiona', () => {
        expect(resolveImportVersion({ enabled: true, fullBuild: false, cacheDir })).toBe('');
    });

    it('el id sale del contenido: sin cambios es el mismo, con un cambio es otro', () => {
        const src = mkdtempSync(join(tmpdir(), 'vc-import-src-'));
        try {
            mkdirSync(join(src, 'sub'));
            writeFileSync(join(src, 'a.ts'), 'export const a = 1;');
            writeFileSync(join(src, 'sub', 'b.vue'), '<template><p/></template>');
            const opts = { enabled: true, fullBuild: true, cacheDir, inputs: [src], salt: 'dev' };
            const first = resolveImportVersion(opts);
            expect(resolveImportVersion(opts)).toBe(first);
            expect(resolveImportVersion({ ...opts, salt: 'prod' })).not.toBe(first);
            writeFileSync(join(src, 'sub', 'b.vue'), '<template><b/></template>');
            const changed = resolveImportVersion(opts);
            expect(changed).not.toBe(first);
            expect(changed).toMatch(/^[a-z0-9]+$/);
            expect(readFileSync(join(cacheDir, 'import-version'), 'utf-8')).toBe(changed);
        } finally {
            rmSync(src, { recursive: true, force: true });
        }
    });
});
