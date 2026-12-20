import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from 'node:process';

import {
    getProjectVueCompiler,
    preCompileVue,
    vueSupportsVapor,
} from '../src/compiler/vuejs';
import { parser } from '../src/compiler/parser';
import { VAPOR_TAG_RE } from '../src/servicios/readConfig';
import { getOptimizedModulePath } from '../src/compiler/module-resolution-optimizer';
import {
    getModulePath,
    resolveVaporVueBuild,
} from '../src/utils/module-resolver';

const SFC = `
<script setup vapor lang="ts">
import { ref } from 'vue';
import Child from './Child.vue';
const count = ref(0);
function inc() { count.value++; }
</script>
<template>
  <div class="x" @click="inc">{{ count }}<Child /></div>
</template>
<style scoped>.x { color: red; }</style>
`;

describe('Vue 3.6 Vapor mode', () => {
    beforeEach(() => {
        delete env.VAPOR;
        delete env.VAPOR_FORCE_ALL;
    });

    afterEach(() => {
        delete env.VAPOR;
        delete env.VAPOR_FORCE_ALL;
        vi.restoreAllMocks();
    });

    it('detecta versiones de Vue con soporte Vapor', () => {
        expect(vueSupportsVapor('3.6.0-rc.20')).toBe(true);
        expect(vueSupportsVapor('3.6.0')).toBe(true);
        expect(vueSupportsVapor('4.0.0')).toBe(true);
        expect(vueSupportsVapor('3.5.48')).toBe(false);
        expect(vueSupportsVapor(null)).toBe(false);
    });

    it('compila <script setup vapor> con un único export default y render Vapor', async () => {
        const res = await preCompileVue(
            SFC,
            join(process.cwd(), 'src/App.vue'),
            false,
        );
        expect(res.error).toBeNull();
        const code = res.data!;
        expect(code).toMatch(/__vapor: true|_defineVaporComponent/);
        expect(code).toContain('const __versa_sfc__ =');
        expect(code).toContain('__versa_sfc__.render = render;');
        expect(code).toContain('__versa_sfc__.__hmrId = "');
        expect(code).toContain('__versa_sfc__.__hmrScriptId = "');
        expect(code).toContain('__VERSA_HMR_DEFS__');
        // scopeId y style tag comparten el id estable de `__hmrId`
        const id = /__hmrId = "([^"]+)"/.exec(code)?.[1];
        expect(id).toBeTruthy();
        expect(code).toContain(`__versa_sfc__.__scopeId = "data-v-${id}"`);
        expect(code).toContain(`styleTag.setAttribute('data-v-${id}'`);
        expect(code).not.toContain('versaComponentKey');
        expect(code).not.toContain(':key=');
        expect(code.match(/export default/g)).toHaveLength(1);
        expect(code).toContain('export default __versa_sfc__;');
        // Componente importado conservado en bindingMetadata (no _createAssetComponent)
        expect(code).toContain('_createComponent($setup.Child');
        expect(code).not.toContain('_createAssetComponent');

        const parsed = await parser('temp.js', code, 'js');
        expect(parsed?.errors ?? []).toHaveLength(0);
    });

    it('mantiene __hmrId estable y __hmrScriptId solo cambia al editar el script', async () => {
        const file = join(process.cwd(), 'src/Stable.vue');
        const a = await preCompileVue(SFC, file, false);
        const b = await preCompileVue(
            SFC.replace('{{ count }}', '{{ count }}!'),
            file,
            false,
        );
        const c = await preCompileVue(
            SFC.replace('count.value++', 'count.value += 2'),
            file,
            false,
        );
        const id = (s: string) => /__hmrId = "([^"]+)"/.exec(s)?.[1];
        const scriptId = (s: string) =>
            /__hmrScriptId = "([^"]+)"/.exec(s)?.[1];

        expect(a.error).toBeNull();
        expect(b.error).toBeNull();
        expect(c.error).toBeNull();
        expect(id(a.data!)).toBeTruthy();
        expect(id(a.data!)).toBe(id(b.data!));
        expect(id(a.data!)).toBe(id(c.data!));
        expect(scriptId(a.data!)).toBe(scriptId(b.data!));
        expect(scriptId(a.data!)).not.toBe(scriptId(c.data!));
    });

    it('incluye <script setup> en la firma HMR aunque exista <script> normal', async () => {
        const base = `<script>
export default { inheritAttrs: false };
</script>
<script setup vapor>
const a = 1;
</script>
<template><div>{{ a }}</div></template>
`;
        const file = join(process.cwd(), 'src/Combined.vue');
        const a = await preCompileVue(base, file, false);
        const b = await preCompileVue(
            base.replace('const a = 1;', 'const a = 2;'),
            file,
            false,
        );
        const sig = (s: string | null) =>
            /__hmrScriptId = "([^"]+)"/.exec(s ?? '')?.[1];
        expect(a.error).toBeNull();
        expect(b.error).toBeNull();
        expect(sig(a.data)).toBeTruthy();
        expect(sig(b.data)).not.toBe(sig(a.data));
    });

    it('compila un SFC solo <template vapor>', async () => {
        const res = await preCompileVue(
            `<template vapor><p>{{ 1 + 1 }}</p></template>`,
            join(process.cwd(), 'src/OnlyTpl.vue'),
            false,
        );
        expect(res.error).toBeNull();
        expect(res.data).toContain('const __versa_sfc__ = { __vapor: true');
        expect(res.data).toContain('__versa_sfc__.render = render;');
        expect(res.data).toContain('export default __versa_sfc__;');
        expect(res.data).not.toContain('versaComponentKey');
    });

    it('con VAPOR_FORCE_ALL fuerza Vapor en <script setup> y respeta <script> normal', async () => {
        env.VAPOR = 'true';
        env.VAPOR_FORCE_ALL = 'true';
        const setup = await preCompileVue(
            `<script setup>\nconst x = 1;\n</script>\n<template><div>{{ x }}</div></template>`,
            join(process.cwd(), 'src/EnvSetup.vue'),
            false,
        );
        expect(setup.error).toBeNull();
        expect(setup.data).toContain('__vapor: true');

        const normal = await preCompileVue(
            `<script>\nexport default { data: () => ({ x: 1 }) };\n</script>\n<template><div>{{ x }}</div></template>`,
            join(process.cwd(), 'src/EnvNormal.vue'),
            false,
        );
        expect(normal.error).toBeNull();
        expect(normal.data).not.toContain('__vapor: true');
        expect(normal.data).toContain('export default');
    });

    it('el atributo vapor convierte solo ese SFC; el resto queda en VDOM', async () => {
        env.VAPOR = 'true'; // runtime with-vapor activo por el atributo de otro SFC
        const tagged = await preCompileVue(
            SFC,
            join(process.cwd(), 'src/Tagged.vue'),
            false,
        );
        const plain = await preCompileVue(
            `<script setup>\nimport { ref } from 'vue';\nconst x = ref(1);\n</script>\n<template><p>{{ x }}</p></template>`,
            join(process.cwd(), 'src/Plain.vue'),
            false,
        );
        expect(tagged.error).toBeNull();
        expect(plain.error).toBeNull();
        expect(tagged.data).toContain('__versa_sfc__');
        expect(plain.data).toContain('versaComponentKey');
        expect(plain.data).not.toContain('__versa_sfc__');
    });

    it('no inyecta metadatos HMR de desarrollo en producción', async () => {
        const res = await preCompileVue(
            SFC,
            join(process.cwd(), 'src/App.vue'),
            true,
        );
        expect(res.error).toBeNull();
        expect(res.data).toMatch(/__vapor: true|_defineVaporComponent/);
        expect(res.data).not.toContain('__hmrId');
        expect(res.data).not.toContain('__VERSA_HMR_DEFS__');
    });

    it('VDOM conserva su compilación e incluye metadatos HMR oficiales en dev', async () => {
        const res = await preCompileVue(
            `<script setup>\nimport { ref } from 'vue';\nconst msg = ref('hola');\n</script>\n<template><p>{{ msg }}</p></template>`,
            join(process.cwd(), 'src/Vdom.vue'),
            false,
        );
        expect(res.error).toBeNull();
        expect(res.data).toContain('versaComponentKey');
        expect(res.data).not.toContain('__vapor: true');
        expect(res.data).toContain('__hmrId = "');
        expect(res.data).toContain('__hmrScriptId = "');
        expect(res.data).toContain('__VERSA_HMR_DEFS__');
        expect(res.data!.match(/export default/g)).toHaveLength(1);
    });

    it('resuelve el compiler-sfc del proyecto con createRequire', () => {
        const projectVue = getProjectVueCompiler();
        expect(projectVue).not.toBeNull();
        expect(projectVue!.version).toMatch(/^\d+\.\d+\.\d+/);
        expect(typeof projectVue!.compiler.parse).toBe('function');
        expect(vueSupportsVapor(projectVue!.version)).toBe(true);
    });

    it('resuelve el build with-vapor de vue cuando VAPOR está activo', async () => {
        const devBuild = resolveVaporVueBuild();
        expect(devBuild).toMatch(/vue\.runtime-with-vapor\.esm-browser\.js$/);

        const previousProd = env.isPROD;
        env.isPROD = 'true';
        const prodBuild = resolveVaporVueBuild();
        env.isPROD = previousProd;
        expect(prodBuild).toMatch(
            /vue\.runtime-with-vapor\.esm-browser\.prod\.js$/,
        );

        const previousVapor = env.VAPOR;
        env.VAPOR = 'true';
        expect(getModulePath('vue', '/tmp/x.js')).toMatch(
            /vue\.runtime-with-vapor\.esm-browser/,
        );
        // El optimizador de módulos tiene su propio índice: también debe
        // devolver el build with-vapor y no el VDOM por defecto.
        expect((await getOptimizedModulePath('vue', '/tmp/x.js')).path).toMatch(
            /vue\.runtime-with-vapor\.esm-browser/,
        );
        env.VAPOR = 'false';
        expect(getModulePath('vue', '/tmp/x.js')).toMatch(
            /vue\.esm-browser\.js$/,
        );
        env.VAPOR = previousVapor;
    });
});

describe('Vapor: casos límite', () => {
    afterEach(() => {
        delete env.VAPOR;
        delete env.VAPOR_FORCE_ALL;
    });

    const sig = (s: string | null | undefined) =>
        /__hmrScriptId = "([^"]+)"/.exec(s ?? '')?.[1];

    it('VAPOR_TAG_RE solo reconoce el atributo vapor suelto', () => {
        for (const yes of [
            '<script setup vapor>',
            '<script setup vapor lang="ts">',
            '<template vapor>',
            '<script vapor/>',
        ]) {
            expect(VAPOR_TAG_RE.test(yes), yes).toBe(true);
        }
        for (const no of [
            '<template v-if="vapor">',
            '<template #vapor>',
            '<template v-if="a && vapor">',
            '<script setup lang="ts" data-x="vaporMode">',
            '<div vapor>',
        ]) {
            expect(VAPOR_TAG_RE.test(no), no).toBe(false);
        }
    });

    it('un <template v-if="vapor"> anidado no activa Vapor', async () => {
        const res = await preCompileVue(
            `<script setup>\nconst vapor = true;\n</script>\n<template><div><template v-if="vapor"><p>x</p></template></div></template>`,
            join(process.cwd(), 'src/NotVapor.vue'),
            false,
        );
        expect(res.error).toBeNull();
        expect(res.data).not.toContain('__versa_sfc__');
    });

    it('editar v-bind() en <style> cambia __hmrScriptId (afecta setup)', async () => {
        const base = `<script setup vapor>\nimport { ref } from 'vue';\nconst c = ref('red');\nconst d = ref('blue');\n</script>\n<template><p class="x">hola</p></template>\n<style>.x { color: v-bind(c); }</style>`;
        const file = join(process.cwd(), 'src/CssVars.vue');
        const a = await preCompileVue(base, file, false);
        const b = await preCompileVue(
            base.replace('v-bind(c)', 'v-bind(d)'),
            file,
            false,
        );
        const c = await preCompileVue(
            base.replace('color:', 'background:'),
            file,
            false,
        );
        expect(a.error).toBeNull();
        expect(sig(b.data)).not.toBe(sig(a.data));
        // CSS sin cambio de variables: sigue siendo rerender
        expect(sig(c.data)).toBe(sig(a.data));
    });

    it('VDOM: usar en el template un componente ya importado cambia __hmrScriptId', async () => {
        const base = `<script setup>\nimport Child from './Child.vue';\n</script>\n<template><p>hola</p></template>`;
        const file = join(process.cwd(), 'src/UsesChild.vue');
        const a = await preCompileVue(base, file, false);
        const b = await preCompileVue(
            base.replace('<p>hola</p>', '<p>hola<Child /></p>'),
            file,
            false,
        );
        const c = await preCompileVue(
            base.replace('hola', 'chao'),
            file,
            false,
        );
        expect(a.error).toBeNull();
        expect(b.error).toBeNull();
        // `rerender` no actualiza `components` de la definición vieja → reload
        expect(sig(b.data)).not.toBe(sig(a.data));
        expect(sig(c.data)).toBe(sig(a.data));
    });

    it('SFC solo <template vapor> en producción no lleva metadatos HMR', async () => {
        const res = await preCompileVue(
            `<template vapor><p>x</p></template>`,
            join(process.cwd(), 'src/OnlyTplProd.vue'),
            true,
        );
        expect(res.error).toBeNull();
        expect(res.data).toContain('__vapor: true');
        expect(res.data).not.toContain('__hmrId');
    });

    it('falla con un mensaje claro si el proyecto no tiene vue >= 3.6', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'versa-novue-'));
        const prev = process.cwd();
        process.chdir(dir);
        try {
            expect(getProjectVueCompiler()).toBeNull();
            const res = await preCompileVue(
                `<template vapor><p>x</p></template>`,
                join(dir, 'src/X.vue'),
                false,
            );
            expect(String(res.error?.message ?? res.error)).toContain(
                'Vapor mode requiere vue >= 3.6',
            );
        } finally {
            process.chdir(prev);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('Producción sin rutas absolutas', () => {
    const sfc = `<script setup>\nconst a = 1;\n</script>\n<template><p class="x">{{ a }}</p></template>\n<style scoped>.x{color:red}</style>`;
    const file = join(process.cwd(), 'src/Secret.vue');

    it('--prod no expone __file ni el atributo HMR del <style> (VDOM y Vapor)', async () => {
        for (const code of [
            sfc,
            sfc.replace('<script setup>', '<script setup vapor>'),
        ]) {
            const res = await preCompileVue(code, file, true);
            expect(res.error).toBeNull();
            expect(res.data).not.toContain(process.cwd());
            expect(res.data).not.toContain('__file');
            expect(res.data).not.toContain('data-versa-hmr-component');
        }
        const tpl = await preCompileVue(
            `<template vapor><p>x</p></template>`,
            file,
            true,
        );
        expect(tpl.data).not.toContain('__file');
    });

    it('en dev se mantienen __file y el atributo HMR', async () => {
        const res = await preCompileVue(sfc, file, false);
        expect(res.data).toContain(`__file = ${JSON.stringify(file)}`);
        expect(res.data).toContain('data-versa-hmr-component');
    });
});

describe('Compatibilidad: compiler-sfc del proyecto (Vue 3.5)', () => {
    it('los SFC VDOM se compilan con el vue/compiler-sfc del proyecto, no con el del compilador', async () => {
        const dir = realpathSync(mkdtempSync(join(tmpdir(), 'versa-vue35-')));
        const real = createRequire(import.meta.url).resolve('vue/compiler-sfc');
        mkdirSync(join(dir, 'node_modules/vue/compiler-sfc'), {
            recursive: true,
        });
        writeFileSync(
            join(dir, 'node_modules/vue/package.json'),
            '{ "name": "vue", "version": "3.5.47" }',
        );
        writeFileSync(
            join(dir, 'node_modules/vue/compiler-sfc/index.js'),
            `const real = require(${JSON.stringify(real)});
module.exports = { ...real, compileScript(...a) { globalThis.__proyectoCompilo = (globalThis.__proyectoCompilo ?? 0) + 1; return real.compileScript(...a); } };`,
        );
        writeFileSync(join(dir, 'package.json'), '{ "name": "p" }');
        const prev = process.cwd();
        process.chdir(dir);
        try {
            (globalThis as any).__proyectoCompilo = 0;
            expect(getProjectVueCompiler()?.version).toBe('3.5.47');
            const res = await preCompileVue(
                `<script setup>\nconst a = 1;\n</script>\n<template><p>{{ a }}</p></template>`,
                join(dir, 'src/A.vue'),
                false,
            );
            expect(res.error).toBeNull();
            expect((globalThis as any).__proyectoCompilo).toBe(1);
        } finally {
            process.chdir(prev);
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('VDOM: ensamblado con genDefaultAs', () => {
    const file = join(process.cwd(), 'src/Opts.vue');
    const cases = {
        'export default de una variable': `<script>\nconst opts = { data() { return { a: 1 }; } };\nexport default opts;\n</script>\n<template><p>{{ a }}</p></template>`,
        'export default defineComponent': `<script lang="ts">\nimport { defineComponent } from 'vue';\nexport default defineComponent({ name: 'Propio', data: () => ({ a: 1 }) });\n</script>\n<template><p>{{ a }}</p></template>`,
        'script setup': `<script setup lang="ts">\nconst a = 1;\n</script>\n<template><p>{{ a }}</p></template>`,
        'solo template': `<template><p>x</p></template>`,
    };
    for (const [name, code] of Object.entries(cases)) {
        it(`${name}: un solo export default, con render y __name`, async () => {
            for (const prod of [false, true]) {
                const res = await preCompileVue(code, file, prod);
                expect(res.error).toBeNull();
                expect(res.data!.match(/\bexport\s+default\b/g)).toHaveLength(
                    1,
                );
                expect(res.data).toMatch(/Opts_component\.render\s*=/);
                expect(res.data).toContain('__name');
            }
        });
    }
    it('respeta el name y components propios', async () => {
        const res = await preCompileVue(
            cases['export default defineComponent'],
            file,
            true,
        );
        expect(res.data).toContain("name: 'Propio'");
    });
});

describe('CSS de los componentes', () => {
    const file = join(process.cwd(), 'src/Css.vue');
    const sfc = `<template><p class="a">x</p></template>
<style scoped>
/* comentario */
.a ,
.b > .c  {
    width: calc(100% - 2px);
    content: "\\f101";
    font-family: "Open  Sans", sans-serif;
}
@media (max-width: 600px) {
    .a:hover { color: red; }
}
@keyframes fade { from { opacity: 0 } to { opacity: 1 } }
.a { animation: fade 1s; }
</style>`;
    const css = (data: string) => {
        const m = /\.innerHTML = ("(?:[^"\\]|\\.)*");/.exec(data);
        expect(m).not.toBeNull();
        return JSON.parse(m![1]!) as string;
    };

    it('--prod minifica el CSS sin cambiar su significado', async () => {
        const res = await preCompileVue(sfc, file, true);
        expect(res.error).toBeNull();
        const out = css(res.data!);
        expect(out).not.toMatch(/\n|comentario/);
        expect(out).toContain('calc(100% - 2px)');
        expect(out).toContain('"Open  Sans"');
        expect(out).toMatch(
            /\.a\[data-v-\w+\],\.b>\.c\[data-v-\w+\]\{width:calc/,
        );
        expect(out).toMatch(
            /@media \(max-width: ?600px\)\{\.a\[data-v-\w+\]:hover\{color:red\}\}/,
        );
        expect(out).toMatch(/@keyframes fade-\w+\{/);
    });

    it('los escapes CSS (íconos) llegan intactos al <style>', async () => {
        for (const prod of [false, true]) {
            const res = await preCompileVue(sfc, file, prod);
            expect(css(res.data!)).toContain(
                'content:'.concat(prod ? '' : ' ', '"\\f101"'),
            );
        }
    });
});
