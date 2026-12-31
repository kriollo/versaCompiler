import {
    existsSync,
    mkdirSync,
    realpathSync,
    rmSync,
    symlinkSync,
    utimesSync,
    writeFileSync,
} from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
    checkProjectFile,
    checkWholeProject,
    resetProjectTypeChecker,
} from '../src/compiler/project-type-checker';

// Dentro del repo: 'vue' y sus tipos se resuelven desde node_modules
const dir = path.join(process.cwd(), 'temp', 'project-type-checker');
const src = path.join(dir, 'src');
const write = (rel: string, content: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), content);
};
const codes = async (rel: string) =>
    (await checkProjectFile(path.join(dir, rel)))?.map(d => d.code) ?? null;

describe('project-type-checker (-t como vue-tsc)', () => {
    const original = process.cwd();

    beforeAll(async () => {
        rmSync(dir, {
            recursive: true,
            force: true,
            maxRetries: 10,
            retryDelay: 200,
        });
        write(
            'tsconfig.json',
            JSON.stringify({
                compilerOptions: {
                    strict: true,
                    module: 'esnext',
                    moduleResolution: 'bundler',
                    target: 'es2023',
                    lib: ['es2023', 'dom'],
                    skipLibCheck: true,
                    allowJs: true,
                    checkJs: true,
                    noEmit: true,
                },
                vueCompilerOptions: { strictTemplates: true },
                include: ['src/**/*'],
            }),
        );
        write(
            'src/ConModel.vue',
            '<script setup lang="ts">\n    const modelo = defineModel<string>({ default: "" });\n</script>\n<template><input v-model="modelo" /></template>\n',
        );
        write(
            'src/MalTemplate.vue',
            '<script setup lang="ts">\n    const n: number = 1;\n</script>\n<template>\n    <p>{{ n.toUpperCase() }}</p>\n</template>\n',
        );
        write(
            'src/usa.ts',
            "import ConModel from './ConModel.vue';\nimport Falta from './Falta.vue';\nexport const c = [ConModel, Falta];\n",
        );
        process.chdir(dir);
        await resetProjectTypeChecker();
    });

    afterAll(async () => {
        process.chdir(original);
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

    it('defineModel no da error (antes: TS2558 sobre el _useModel compilado)', async () => {
        expect(await codes('src/ConModel.vue')).toEqual([]);
    });

    it('revisa el template, con la posición del .vue', async () => {
        const diags = (await checkProjectFile(
            path.join(dir, 'src/MalTemplate.vue'),
        ))!;
        expect(diags.map(d => d.code)).toEqual([2339]);
        expect(diags[0]!.line).toBe(5);
    });

    it('v-model.number puede dejar "" en el modelo: number da TS2322 y number | "" no', async () => {
        const vue = (tipo: string) =>
            `<script setup lang="ts">\n    import { ref } from 'vue';\n    const n = ref<${tipo}>(1);\n</script>\n<template><input type="number" v-model.number="n" /></template>\n`;
        write('src/NumeroEstricto.vue', vue('number'));
        write('src/NumeroVacio.vue', vue("number | ''"));
        const estricto = await codes('src/NumeroEstricto.vue');
        expect(estricto?.length).toBeGreaterThan(0);
        expect(new Set(estricto)).toEqual(new Set([2322]));
        expect(await codes('src/NumeroVacio.vue')).toEqual([]);
        rmSync(path.join(src, 'NumeroEstricto.vue'));
        rmSync(path.join(src, 'NumeroVacio.vue'));
    });

    it('un import a un .vue inexistente es TS2307 (ya no se filtra)', async () => {
        expect(await codes('src/usa.ts')).toEqual([2307]);
    });

    it('reconstruye al cambiar un archivo y toma archivos nuevos', async () => {
        write('src/Falta.vue', '<template><p>ok</p></template>\n');
        // El archivo nuevo cambia la resolución de usa.ts: tocarlo para forzar la reconstrucción
        const t = new Date(Date.now() + 2000);
        utimesSync(path.join(src, 'usa.ts'), t, t);
        expect(await codes('src/usa.ts')).toEqual([]);

        write('src/Nuevo.ts', 'export const x: number = "no";\n');
        expect(await codes('src/Nuevo.ts')).toEqual([2322]);
    });

    it('un archivo fuera del include también se verifica (entra como raíz, como en el editor)', async () => {
        write('otro/fuera.ts', 'export const x: number = "no";\n');
        expect(await codes('otro/fuera.ts')).toEqual([2322]);
    });

    it('deja el tsconfig envoltorio en la caché y un error se sigue reportando en la corrida siguiente', async () => {
        write('src/ConError.ts', 'export const x: number = "no";\n');
        expect(await codes('src/ConError.ts')).toEqual([2322]);
        expect(
            existsSync(
                path.join(
                    dir,
                    'node_modules/.cache/versacompiler/tsconfig.typecheck.json',
                ),
            ),
        ).toBe(true);
        await resetProjectTypeChecker(); // otra corrida: worker y proceso de TypeScript nuevos
        expect(await codes('src/ConError.ts')).toEqual([2322]);
    });

    it('--all: checkWholeProject devuelve los errores de todo el proyecto por archivo', async () => {
        await resetProjectTypeChecker();
        const porArchivo = (await checkWholeProject())!;
        const conError = [...porArchivo.keys()]
            .map(f => path.relative(dir, f).replace(/\\/g, '/'))
            .sort();
        // otro/fuera.ts no está en el include: el worker nuevo no lo tiene como raíz extra
        expect(conError).toEqual([
            'src/ConError.ts',
            'src/MalTemplate.vue',
            'src/Nuevo.ts',
        ]);
    });

    it('no reporta errores de tipos de JS de terceros (vendor)', async () => {
        write('src/vendor/lib.js', 'const n = 1;\nn.toUpperCase();\n');
        await resetProjectTypeChecker();
        expect(await codes('src/vendor/lib.js')).toEqual([]);
        const todo = (await checkWholeProject())!;
        expect([...todo.keys()].some(f => f.includes('/vendor/'))).toBe(false);
    });

    it('reemplaza un symlink roto de la caché en vez de fallar con EEXIST', async () => {
        await resetProjectTypeChecker();
        const cacheModules = path.join(
            dir,
            'node_modules/.cache/versacompiler/node_modules',
        );
        rmSync(cacheModules, { recursive: true, force: true });
        mkdirSync(cacheModules, { recursive: true });
        // Un symlink roto hace fallar realpathSync; antes se saltaba el
        // unlink y symlinkSync lanzaba EEXIST.
        // junction: en Windows no pide administrador ni Modo de desarrollador (como la caché real)
        symlinkSync(
            path.join(dir, 'no-existe'),
            path.join(cacheModules, 'typescript'),
            'junction',
        );
        expect(await codes('src/ConModel.vue')).toEqual([]);
        expect(realpathSync(path.join(cacheModules, 'typescript'))).toMatch(
            /typescript/,
        );
    });
});
