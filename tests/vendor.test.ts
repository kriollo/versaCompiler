import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { logger } from '../src/servicios/logger';
import {
    avisarSiCommonJS,
    copyVendorFile,
    devModuleUrl,
    isVendorEnabled,
    resetVendorCache,
    toVendorUrl,
} from '../src/compiler/vendor';

describe('vendor - salida de producción sin node_modules', () => {
    const originalCwd = process.cwd();
    const keys = ['isPROD', 'VENDOR', 'PATH_DIST'] as const;
    const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-vendor-'));
        process.chdir(dir);
        resetVendorCache();
        process.env.isPROD = 'true';
        process.env.VENDOR = 'true';
        process.env.PATH_DIST = './dist';
    });

    afterEach(() => {
        process.chdir(originalCwd);
        rmSync(dir, { recursive: true, force: true });
        for (const k of keys) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    it('solo se activa en --prod y si vendor no es false', () => {
        expect(isVendorEnabled()).toBe(true);
        process.env.VENDOR = 'false';
        expect(isVendorEnabled()).toBe(false);
        process.env.VENDOR = 'true';
        process.env.isPROD = 'false';
        expect(isVendorEnabled()).toBe(false);
    });

    it('reescribe /node_modules/... a /<outDir>/vendor/...', () => {
        expect(toVendorUrl('/node_modules/vue/dist/vue.js')).toBe(
            '/dist/vendor/vue/dist/vue.js',
        );
        expect(toVendorUrl('/src/a.js')).toBeNull();
    });

    it('copia el archivo y sus imports relativos, con la misma estructura', async () => {
        const pkg = path.join(dir, 'node_modules', 'lib', 'esm');
        mkdirSync(path.join(pkg, 'util'), { recursive: true });
        writeFileSync(
            path.join(pkg, 'index.js'),
            "import { a } from './util/a.js';\nexport * from './b.js';\nexport const lazy = () => import('./c.js');\nimport 'otro-paquete';\n",
        );
        writeFileSync(path.join(pkg, 'util', 'a.js'), 'export const a = 1;\n');
        writeFileSync(path.join(pkg, 'b.js'), 'export const b = 2;\n');
        writeFileSync(path.join(pkg, 'c.js'), 'export default 3;\n');

        await copyVendorFile('/node_modules/lib/esm/index.js');

        const out = path.join(dir, 'dist', 'vendor', 'lib', 'esm');
        for (const f of ['index.js', 'util/a.js', 'b.js', 'c.js']) {
            expect(existsSync(path.join(out, f))).toBe(true);
        }
    });

    it('vuelve a copiar si outDir se borró entre dos builds', async () => {
        const pkg = path.join(dir, 'node_modules', 'lib');
        mkdirSync(pkg, { recursive: true });
        writeFileSync(path.join(pkg, 'index.js'), 'export const a = 1;\n');
        const out = path.join(dir, 'dist', 'vendor', 'lib', 'index.js');

        await copyVendorFile('/node_modules/lib/index.js');
        rmSync(path.join(dir, 'dist'), { recursive: true });
        await copyVendorFile('/node_modules/lib/index.js');
        expect(existsSync(out)).toBe(true);
    });

    it('reescribe los imports bare dentro del archivo copiado hacia vendor', async () => {
        for (const name of ['router', 'core']) {
            mkdirSync(path.join(dir, 'node_modules', name), {
                recursive: true,
            });
        }
        writeFileSync(
            path.join(dir, 'node_modules', 'router', 'index.js'),
            "import { ref } from 'core';\nexport { ref };\n",
        );
        writeFileSync(
            path.join(dir, 'node_modules', 'core', 'index.js'),
            'export const ref = 1;\n',
        );

        await copyVendorFile('/node_modules/router/index.js', async spec =>
            spec === 'core' ? '/node_modules/core/index.js' : null,
        );

        const router = readFileSync(
            path.join(dir, 'dist', 'vendor', 'router', 'index.js'),
            'utf8',
        );
        expect(router).toContain('from "/dist/vendor/core/index.js"');
        expect(
            existsSync(path.join(dir, 'dist', 'vendor', 'core', 'index.js')),
        ).toBe(true);
    });

    it('no corrompe el literal cuando oxc entrega el mismo import en staticImports y en staticExports', async () => {
        // `import { default as x }` aparece en ambas listas de oxc-parser (así le pasa a
        // apexcharts/core en apexcharts.esm.js): reemplazar dos veces el mismo rango dejaba
        // la cola del path nuevo pegada (`…core.esm.js"pexcharts/dist/core.esm.js"`).
        mkdirSync(path.join(dir, 'node_modules', 'core'), { recursive: true });
        mkdirSync(path.join(dir, 'node_modules', 'lib'), { recursive: true });
        writeFileSync(
            path.join(dir, 'node_modules', 'core', 'index.js'),
            'export const ref = 1;\nexport default ref;\n',
        );
        writeFileSync(
            path.join(dir, 'node_modules', 'lib', 'index.js'),
            "import * as core from 'core';\nimport coreDefault from 'core';\nimport { default as default2 } from 'core';\nexport { core, coreDefault, default2 };\n",
        );

        await copyVendorFile('/node_modules/lib/index.js', async spec =>
            spec === 'core' ? '/node_modules/core/index.js' : null,
        );

        const out = readFileSync(
            path.join(dir, 'dist', 'vendor', 'lib', 'index.js'),
            'utf8',
        );
        expect(out).toBe(
            'import * as core from "/dist/vendor/core/index.js";\n' +
                'import coreDefault from "/dist/vendor/core/index.js";\n' +
                'import { default as default2 } from "/dist/vendor/core/index.js";\n' +
                'export { core, coreDefault, default2 };\n',
        );
    });

    it('usa / en la URL aunque outDir venga con barras de Windows', () => {
        process.env.PATH_DIST = '.\\public\\js';
        expect(toVendorUrl('/node_modules/vue/x.js')).toBe(
            '/public/js/vendor/vue/x.js',
        );
    });
});

describe('vendor - .mjs en producción', () => {
    const originalCwd = process.cwd();
    const keys = ['isPROD', 'VENDOR', 'PATH_DIST'] as const;
    const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-vendor-mjs-'));
        process.chdir(dir);
        resetVendorCache();
        process.env.isPROD = 'true';
        delete process.env.VENDOR;
        process.env.PATH_DIST = './public';
    });

    afterEach(() => {
        process.chdir(originalCwd);
        rmSync(dir, { recursive: true, force: true });
        for (const k of keys) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    it('copia los .mjs como .mjs.js y reescribe sus imports relativos a ese nombre', async () => {
        const pkg = path.join(dir, 'node_modules', 'xlsx');
        mkdirSync(path.join(pkg, 'dist'), { recursive: true });
        writeFileSync(
            path.join(pkg, 'xlsx.mjs'),
            "import { cp } from './dist/cpexcel.full.mjs';\nexport const read = cp;\n",
        );
        writeFileSync(
            path.join(pkg, 'dist', 'cpexcel.full.mjs'),
            'export const cp = 1;\n',
        );

        expect(toVendorUrl('/node_modules/xlsx/xlsx.mjs')).toBe(
            '/public/vendor/xlsx/xlsx.mjs.js',
        );
        await copyVendorFile('/node_modules/xlsx/xlsx.mjs');

        const out = path.join(dir, 'public', 'vendor', 'xlsx');
        expect(readFileSync(path.join(out, 'xlsx.mjs.js'), 'utf-8')).toContain(
            '"./dist/cpexcel.full.mjs.js"',
        );
        expect(existsSync(path.join(out, 'dist', 'cpexcel.full.mjs.js'))).toBe(
            true,
        );
        expect(existsSync(path.join(out, 'xlsx.mjs'))).toBe(false);
    });
});

describe('vendor - desarrollo: solo a vendor lo que importa paquetes por nombre', () => {
    const originalCwd = process.cwd();
    const keys = ['isPROD', 'VENDOR', 'PATH_DIST'] as const;
    const saved = Object.fromEntries(keys.map(k => [k, process.env[k]]));
    let dir: string;
    const archivo = (rel: string, code: string) => {
        mkdirSync(path.dirname(path.join(dir, 'node_modules', rel)), {
            recursive: true,
        });
        writeFileSync(path.join(dir, 'node_modules', rel), code);
    };
    const leer = (rel: string) =>
        readFileSync(path.join(dir, 'public', 'vendor-dev', rel), 'utf-8');
    // Como apexcharts 7+: apexcharts.esm.js importa "apexcharts/core" por nombre; full.esm.js importa "apexcharts"
    const resolver = async (s: string) =>
        ({
            'apexcharts/core': '/node_modules/apexcharts/dist/core.esm.js',
            apexcharts: '/node_modules/apexcharts/dist/apexcharts.esm.js',
            vue: '/node_modules/vue/dist/vue.esm-browser.js',
        })[s] ?? null;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-vendor-dev-'));
        process.chdir(dir);
        resetVendorCache();
        process.env.isPROD = 'false';
        delete process.env.VENDOR;
        process.env.PATH_DIST = './public';
        archivo(
            'apexcharts/dist/core.esm.js',
            "import './chunks/x.js';\nexport default 1;\n",
        );
        archivo('apexcharts/dist/chunks/x.js', 'export const x = 1;\n');
        archivo(
            'apexcharts/dist/apexcharts.esm.js',
            'import * as _core from "apexcharts/core";\nexport { default as default2 } from "apexcharts/core";\n' +
                "import { y } from './chunks/y.js';\nconst m = () => import('apexcharts/core');\n",
        );
        archivo('apexcharts/dist/chunks/y.js', 'export const y = 2;\n');
        archivo(
            'apexcharts/dist/full.esm.js',
            'import ApexCharts from "apexcharts";\nexport default ApexCharts;\n',
        );
        archivo('vue/dist/vue.esm-browser.js', 'export const ref = 1;\n');
        archivo(
            'vue-router/dist/vue-router.esm-browser.js',
            'import { ref } from "vue";\nexport { ref };\n',
        );
    });

    afterEach(() => {
        process.chdir(originalCwd);
        rmSync(dir, { recursive: true, force: true });
        for (const k of keys) {
            if (saved[k] === undefined) delete process.env[k];
            else process.env[k] = saved[k];
        }
    });

    it('un paquete sin imports por nombre (Vue) sigue en /node_modules y no se copia', async () => {
        expect(
            await devModuleUrl(
                '/node_modules/vue/dist/vue.esm-browser.js',
                resolver,
            ),
        ).toBe('/node_modules/vue/dist/vue.esm-browser.js');
        expect(
            await devModuleUrl(
                '/node_modules/apexcharts/dist/core.esm.js',
                resolver,
            ),
        ).toBe('/node_modules/apexcharts/dist/core.esm.js');
        expect(existsSync(path.join(dir, 'public', 'vendor-dev'))).toBe(false);
    });

    it('copia a vendor el que importa por nombre, con cada import a la URL única del archivo', async () => {
        expect(
            await devModuleUrl(
                '/node_modules/apexcharts/dist/apexcharts.esm.js',
                resolver,
            ),
        ).toBe('/public/vendor-dev/apexcharts/dist/apexcharts.esm.js');
        const out = leer('apexcharts/dist/apexcharts.esm.js');
        expect(out).not.toMatch(/["']apexcharts\/core["']/);
        // core.esm.js no importa nada por nombre: se referencia en /node_modules, no se copia
        expect(
            out.match(/"\/node_modules\/apexcharts\/dist\/core\.esm\.js"/g),
        ).toHaveLength(3);
        // un relativo sin imports por nombre pasa a su ruta absoluta en /node_modules (misma URL que el resto)
        expect(out).toContain('"/node_modules/apexcharts/dist/chunks/y.js"');
        expect(
            existsSync(
                path.join(
                    dir,
                    'public',
                    'vendor-dev',
                    'apexcharts',
                    'dist',
                    'core.esm.js',
                ),
            ),
        ).toBe(false);
        // nunca toca vendor/ (puede estar versionado) y vendor-dev/ se ignora en git
        expect(existsSync(path.join(dir, 'public', 'vendor'))).toBe(false);
        expect(
            readFileSync(
                path.join(dir, 'public', 'vendor-dev', '.gitignore'),
                'utf-8',
            ),
        ).toContain('*');
    });

    it('si lo importado también necesita vendor, apunta a su copia (full → apexcharts → core)', async () => {
        expect(
            await devModuleUrl(
                '/node_modules/apexcharts/dist/full.esm.js',
                resolver,
            ),
        ).toBe('/public/vendor-dev/apexcharts/dist/full.esm.js');
        expect(leer('apexcharts/dist/full.esm.js')).toContain(
            '"/public/vendor-dev/apexcharts/dist/apexcharts.esm.js"',
        );
        expect(leer('apexcharts/dist/apexcharts.esm.js')).toContain(
            '"/node_modules/apexcharts/dist/core.esm.js"',
        );
    });

    it('vue-router importa "vue": va a vendor apuntando al mismo Vue de /node_modules (una sola instancia)', async () => {
        expect(
            await devModuleUrl(
                '/node_modules/vue-router/dist/vue-router.esm-browser.js',
                resolver,
            ),
        ).toBe('/public/vendor-dev/vue-router/dist/vue-router.esm-browser.js');
        expect(leer('vue-router/dist/vue-router.esm-browser.js')).toContain(
            'from "/node_modules/vue/dist/vue.esm-browser.js"',
        );
    });

    it('compilando en paralelo, todos los imports de un paquete van a la misma copia y ya escrita', async () => {
        const url = '/node_modules/vue-router/dist/vue-router.esm-browser.js';
        const destino = path.join(
            dir,
            'public',
            'vendor-dev',
            'vue-router',
            'dist',
            'vue-router.esm-browser.js',
        );
        const urls = await Promise.all(
            Array.from({ length: 8 }, async () => {
                const resultado = await devModuleUrl(url, resolver);
                // quien recibe la URL de vendor-dev puede importarla: el archivo ya existe
                expect(existsSync(destino)).toBe(true);
                return resultado;
            }),
        );
        expect(new Set(urls)).toEqual(
            new Set([
                '/public/vendor-dev/vue-router/dist/vue-router.esm-browser.js',
            ]),
        );
    });

    it('imports circulares no se cuelgan', async () => {
        archivo('ciclo/a.js', 'import "ciclo/b";\nexport const a = 1;\n');
        archivo('ciclo/b.js', 'import "ciclo/a";\nexport const b = 1;\n');
        const r = async (s: string) =>
            ({
                'ciclo/a': '/node_modules/ciclo/a.js',
                'ciclo/b': '/node_modules/ciclo/b.js',
            })[s] ?? null;
        expect(await devModuleUrl('/node_modules/ciclo/a.js', r)).toBe(
            '/public/vendor-dev/ciclo/a.js',
        );
        expect(leer('ciclo/a.js')).toContain('"/public/vendor-dev/ciclo/b.js"');
        expect(leer('ciclo/b.js')).toContain('"/public/vendor-dev/ciclo/a.js"');
    });

    it('un .mjs va a vendor-dev como .mjs.js (Apache y el router de PHP no sirven .mjs)', async () => {
        archivo('xlsx/xlsx.mjs', 'export const read = 1;\n');
        expect(
            await devModuleUrl('/node_modules/xlsx/xlsx.mjs', resolver),
        ).toBe('/public/vendor-dev/xlsx/xlsx.mjs.js');
        expect(leer('xlsx/xlsx.mjs.js')).toContain('export const read');
    });

    it('con vendor: false no toca nada', async () => {
        process.env.VENDOR = 'false';
        expect(
            await devModuleUrl(
                '/node_modules/apexcharts/dist/apexcharts.esm.js',
                resolver,
            ),
        ).toBe('/node_modules/apexcharts/dist/apexcharts.esm.js');
    });
});

describe('vendor - aviso de paquetes CommonJS', () => {
    const originalCwd = process.cwd();
    let dir: string;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-vendor-cjs-'));
        process.chdir(dir);
        resetVendorCache();
        mkdirSync(path.join(dir, 'node_modules/solo-cjs'), { recursive: true });
        mkdirSync(path.join(dir, 'node_modules/con-esm'), { recursive: true });
        writeFileSync(
            path.join(dir, 'node_modules/solo-cjs/index.js'),
            "const dep = require('otro');\nmodule.exports = { dep };\n",
        );
        writeFileSync(
            path.join(dir, 'node_modules/con-esm/index.js'),
            'export default 1;\n',
        );
    });

    afterEach(() => {
        process.chdir(originalCwd);
        rmSync(dir, { recursive: true, force: true });
        vi.restoreAllMocks();
    });

    it('avisa una vez por un archivo CommonJS y nunca por uno ESM', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
        await avisarSiCommonJS('/node_modules/solo-cjs/index.js');
        await avisarSiCommonJS('/node_modules/solo-cjs/index.js');
        await avisarSiCommonJS('/node_modules/con-esm/index.js');
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0]![0])).toContain(
            'solo-cjs/index.js es CommonJS',
        );
    });
});
