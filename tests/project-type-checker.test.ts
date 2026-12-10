import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
    checkProjectFile,
    resetProjectTypeChecker,
} from '../src/compiler/project-type-checker';

// Dentro del repo: 'vue' y sus tipos se resuelven desde node_modules
const dir = path.join(process.cwd(), 'temp', 'project-type-checker');
const src = path.join(dir, 'src');
const write = (rel: string, content: string) => {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    writeFileSync(path.join(dir, rel), content);
};
const codes = (rel: string) =>
    checkProjectFile(path.join(dir, rel))?.map(d => d.code) ?? null;

describe('project-type-checker (-t como vue-tsc)', () => {
    const original = process.cwd();

    beforeAll(() => {
        rmSync(dir, { recursive: true, force: true });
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
        resetProjectTypeChecker();
    });

    afterAll(() => {
        process.chdir(original);
        resetProjectTypeChecker();
        rmSync(dir, { recursive: true, force: true });
    });

    it('defineModel no da error (antes: TS2558 sobre el _useModel compilado)', () => {
        expect(codes('src/ConModel.vue')).toEqual([]);
    });

    it('revisa el template, con la posición del .vue', () => {
        const diags = checkProjectFile(path.join(dir, 'src/MalTemplate.vue'))!;
        expect(diags.map(d => d.code)).toEqual([2339]);
        const pos = diags[0]!.file!.getLineAndCharacterOfPosition(
            diags[0]!.start!,
        );
        expect(pos.line + 1).toBe(5);
    });

    it('un import a un .vue inexistente es TS2307 (ya no se filtra)', () => {
        expect(codes('src/usa.ts')).toEqual([2307]);
    });

    it('reconstruye al cambiar un archivo y toma archivos nuevos', () => {
        write('src/Falta.vue', '<template><p>ok</p></template>\n');
        // El archivo nuevo cambia la resolución de usa.ts: tocarlo para forzar la reconstrucción
        const t = new Date(Date.now() + 2000);
        utimesSync(path.join(src, 'usa.ts'), t, t);
        expect(codes('src/usa.ts')).toEqual([]);

        write('src/Nuevo.ts', 'export const x: number = "no";\n');
        expect(codes('src/Nuevo.ts')).toEqual([2322]);
    });

    it('un archivo fuera del include también se verifica (entra como raíz, como en el editor)', () => {
        write('otro/fuera.ts', 'export const x: number = "no";\n');
        expect(codes('otro/fuera.ts')).toEqual([2322]);
    });
});
