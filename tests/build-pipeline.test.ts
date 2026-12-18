import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { env } from 'node:process';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BuildPipeline } from '../src/compiler/pipeline/build-pipeline';
import type { Plugin } from '../src/compiler/pipeline/types';

// Plugin mínimo: onLoad lee el archivo del disco tal cual, onTransform no
// toca nada. Suficiente para ejercitar resolución de dependencias sin pasar
// por Vue/TS reales.
function createPassthroughPlugins(): Plugin[] {
    return [
        {
            name: 'test-load',
            async onLoad(args) {
                const fs = await import('node:fs/promises');
                const contents = await fs.readFile(args.path, 'utf-8');
                return { contents, loader: 'js' };
            },
        },
    ];
}

describe('BuildPipeline - resolución de dependencias con alias', () => {
    let dir: string;
    let originalPathAlias: string | undefined;

    beforeEach(() => {
        dir = mkdtempSync(path.join(tmpdir(), 'versa-build-pipeline-'));
        originalPathAlias = env.PATH_ALIAS;
    });

    afterEach(() => {
        rmSync(dir, { recursive: true, force: true });
        if (originalPathAlias === undefined) delete env.PATH_ALIAS;
        else env.PATH_ALIAS = originalPathAlias;
    });

    it('resuelve un import con alias (@/*) al path fuente real y lo agrega a dependencies/ModuleGraph', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        const depFile = path.join(srcDir, 'foo.ts');
        writeFileSync(depFile, 'export const foo = 1;\n');

        const entryFile = path.join(dir, 'entry.ts');
        writeFileSync(
            entryFile,
            "import { foo } from '@/foo';\nexport { foo };\n",
        );

        env.PATH_ALIAS = JSON.stringify({ '@/*': [srcDir] });

        const pipeline = new BuildPipeline(createPassthroughPlugins());
        const result = await pipeline.compileFile(entryFile);

        expect(result.errors).toEqual([]);
        expect(result.dependencies).toContain(depFile);

        const graph = pipeline.getModuleGraph();
        expect(graph.getNode(entryFile)?.imports.has(depFile)).toBe(true);
    });

    it('un import de paquete externo (sin alias configurado) no se agrega a dependencies', async () => {
        const entryFile = path.join(dir, 'entry2.ts');
        writeFileSync(
            entryFile,
            "import { ref } from 'vue';\nexport { ref };\n",
        );
        delete env.PATH_ALIAS;

        const pipeline = new BuildPipeline(createPassthroughPlugins());
        const result = await pipeline.compileFile(entryFile);

        expect(result.errors).toEqual([]);
        expect(result.dependencies).toEqual([]);
    });

    it('lleva los imports ya reescritos al output (./foo.js, /dist/foo.js) al archivo fuente .ts', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        const depFile = path.join(srcDir, 'foo.ts');
        writeFileSync(depFile, 'export const foo = 1;\n');
        const entryFile = path.join(srcDir, 'entry.ts');
        writeFileSync(
            entryFile,
            "import { foo } from './foo.js';\nimport { foo as bar } from '/dist/foo.js';\nexport { foo, bar };\n",
        );

        const original = { dist: env.PATH_DIST, source: env.PATH_SOURCE };
        env.PATH_DIST = './dist';
        env.PATH_SOURCE = srcDir;
        try {
            const pipeline = new BuildPipeline(createPassthroughPlugins());
            const result = await pipeline.compileFile(entryFile);

            expect(result.dependencies).toEqual([depFile, depFile]);
            expect(pipeline.getModuleGraph().invalidate(depFile)).toContain(
                entryFile,
            );
        } finally {
            if (original.dist === undefined) delete env.PATH_DIST;
            else env.PATH_DIST = original.dist;
            if (original.source === undefined) delete env.PATH_SOURCE;
            else env.PATH_SOURCE = original.source;
        }
    });

    it('un import con ?v= (build.importVersion) o #hash resuelve al fuente sin error', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        const depFile = path.join(srcDir, 'foo.ts');
        writeFileSync(depFile, 'export const foo = 1;\n');
        const entryFile = path.join(srcDir, 'entry.ts');
        writeFileSync(
            entryFile,
            [
                "import { foo } from './foo.js?v=abc';",
                "import { foo as bar } from '/dist/foo.js?v=abc';",
                "import { foo as baz } from './foo.js#x';",
                "import falta from './falta.js?v=abc';",
                'export { foo, bar, baz, falta };',
                '',
            ].join('\n'),
        );

        const original = { dist: env.PATH_DIST, source: env.PATH_SOURCE };
        env.PATH_DIST = './dist';
        env.PATH_SOURCE = srcDir;
        try {
            const pipeline = new BuildPipeline(createPassthroughPlugins());
            const result = await pipeline.compileFile(entryFile);

            expect(result.errors).toHaveLength(1);
            expect(result.errors[0]).toMatch(
                /^imports: no existe el archivo importado '\.\/falta\.js\?v=abc'/,
            );
            expect(result.dependencies.slice(0, 3)).toEqual([
                depFile,
                depFile,
                depFile,
            ]);
            expect(pipeline.getModuleGraph().invalidate(depFile)).toContain(
                entryFile,
            );
        } finally {
            if (original.dist === undefined) delete env.PATH_DIST;
            else env.PATH_DIST = original.dist;
            if (original.source === undefined) delete env.PATH_SOURCE;
            else env.PATH_SOURCE = original.source;
        }
    });

    it('reporta un import propio que no existe (TypeScript no lo detecta en .vue)', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        writeFileSync(path.join(srcDir, 'existe.ts'), 'export default 1;\n');
        const entryFile = path.join(srcDir, 'entry.ts');
        writeFileSync(
            entryFile,
            [
                "import a from './existe.js';",
                "import b from './modalPie.js';",
                "import c from '/dist/modalCabecera.js';",
                "import d from '/node_modules/vue/package.json';",
                'export { a, b, c, d };',
                '',
            ].join('\n'),
        );

        const original = { dist: env.PATH_DIST, source: env.PATH_SOURCE };
        env.PATH_DIST = './dist';
        env.PATH_SOURCE = srcDir;
        try {
            const result = await new BuildPipeline(
                createPassthroughPlugins(),
            ).compileFile(entryFile);

            expect(result.errors).toHaveLength(2);
            expect(result.errors[0]).toMatch(
                /^imports: no existe el archivo importado '\.\/modalPie\.js'/,
            );
            expect(result.errors[1]).toMatch(
                /^imports: no existe el archivo importado '\/dist\/modalCabecera\.js'/,
            );
        } finally {
            if (original.dist === undefined) delete env.PATH_DIST;
            else env.PATH_DIST = original.dist;
            if (original.source === undefined) delete env.PATH_SOURCE;
            else env.PATH_SOURCE = original.source;
        }
    });

    it('los re-exports y los import() literales entran al grafo y se validan', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        const reexportado = path.join(srcDir, 'a.ts');
        const dinamico = path.join(srcDir, 'b.ts');
        writeFileSync(reexportado, 'export const a = 1;\n');
        writeFileSync(dinamico, 'export const b = 1;\n');
        const entryFile = path.join(srcDir, 'entry.ts');
        writeFileSync(
            entryFile,
            [
                "export * from './a.js';",
                "export { z } from './falta.js';",
                "export const cargar = () => import('./b.js');",
                'export const variable = (n: string) => import(n);',
                '',
            ].join('\n'),
        );

        const result = await new BuildPipeline(
            createPassthroughPlugins(),
        ).compileFile(entryFile);

        expect(result.dependencies).toContain(reexportado);
        expect(result.dependencies).toContain(dinamico);
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toMatch(/'\.\/falta\.js'/);
    });

    it('indexFile registra los imports de un .vue y un .ts sin compilarlos (grafo al iniciar --watch)', async () => {
        const srcDir = path.join(dir, 'src');
        mkdirSync(srcDir);
        const util = path.join(srcDir, 'util.ts');
        const hijo = path.join(srcDir, 'Hijo.vue');
        const padre = path.join(srcDir, 'Padre.vue');
        const indice = path.join(srcDir, 'index.ts');
        writeFileSync(util, 'export const u = 1;\n');
        writeFileSync(hijo, '<template><p /></template>\n');
        writeFileSync(
            padre,
            "<script setup lang=\"ts\">\n    import Hijo from './Hijo.vue';\n    import { u } from '@/util';\n    import type { X } from '@/tipos';\n</script>\n<template><Hijo :n=\"u\" /></template>\n",
        );
        writeFileSync(indice, "export * from './util';\n");
        env.PATH_ALIAS = JSON.stringify({ '@/*': [srcDir] });

        const pipeline = new BuildPipeline(createPassthroughPlugins());
        await pipeline.indexFile(padre);
        await pipeline.indexFile(indice);

        const graph = pipeline.getModuleGraph();
        expect([...graph.getNode(padre)!.imports].sort()).toEqual(
            [hijo, util].sort(),
        );
        expect(graph.invalidate(util)).toEqual(
            expect.arrayContaining([padre, indice]),
        );
    });

    it('un import con alias a una carpeta fuera de PATH_SOURCE (e@ → examples) no es "inexistente"', async () => {
        const srcDir = path.join(dir, 'src');
        const ejemplos = path.join(dir, 'examples', 'js');
        mkdirSync(srcDir);
        mkdirSync(ejemplos, { recursive: true });
        writeFileSync(
            path.join(ejemplos, 'toggle.vue'),
            '<template><p /></template>\n',
        );
        const entryFile = path.join(srcDir, 'entry.ts');
        writeFileSync(
            entryFile,
            "import t from '/dist/js/toggle.js';\nexport { t };\n",
        );

        const original = {
            dist: env.PATH_DIST,
            source: env.PATH_SOURCE,
            cwd: process.cwd(),
        };
        env.PATH_DIST = './dist';
        env.PATH_SOURCE = srcDir;
        env.PATH_ALIAS = JSON.stringify({
            'e@/*': [path.join(dir, 'examples')],
        });
        try {
            const result = await new BuildPipeline(
                createPassthroughPlugins(),
            ).compileFile(entryFile);
            expect(result.errors).toEqual([]);
        } finally {
            if (original.dist === undefined) delete env.PATH_DIST;
            else env.PATH_DIST = original.dist;
            if (original.source === undefined) delete env.PATH_SOURCE;
            else env.PATH_SOURCE = original.source;
        }
    });
});
