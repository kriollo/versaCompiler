import { existsSync, mkdtempSync, realpathSync } from 'node:fs';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
    flushOutputManifest,
    readOutputManifest,
    recordOutput,
} from '../src/compiler/output-manifest';
import {
    cleanOutputDir,
    getAction,
    isAdditionalWatchFile,
} from '../src/servicios/file-watcher';

// A diferencia de la versión anterior de este archivo (que no importaba nada
// de src/servicios/file-watcher.ts y solo hacía smoke tests genéricos de
// fs/path), este test ejercita cleanOutputDir(), getAction() e
// isAdditionalWatchFile() reales (las dos últimas se exportaron para esto,
// eran internas). WatchDebouncer queda fuera: está fuertemente acoplado al
// pipeline de compilación real (initCompile, getPipelineModuleGraph,
// emitirCambios, etc.) y testearlo de forma significativa requeriría mockear
// todo ese pipeline — es un esfuerzo de test aparte, no housekeeping.
describe('file-watcher - cleanOutputDir', () => {
    // cwd temporal: el registro de salidas vive en <cwd>/node_modules/.cache
    let proj: string;
    let out: string;
    const prevCwd = process.cwd();

    beforeEach(async () => {
        // realpath: en macOS tmpdir es /var → /private/var y process.cwd() devuelve la ruta real
        proj = realpathSync(mkdtempSync(join(tmpdir(), 'versa-clean-')));
        process.chdir(proj);
        out = join(proj, 'public');
        await mkdir(join(out, 'js', 'sub'), { recursive: true });
        await mkdir(join(out, 'img'), { recursive: true });
        await writeFile(join(out, 'js', 'app.js'), 'x', 'utf-8');
        await writeFile(join(out, 'js', 'sub', 'nested.js'), 'x', 'utf-8');
        await writeFile(join(out, 'js', 'manual.js'), 'propio', 'utf-8');
        await writeFile(join(out, 'img', 'logo.png'), 'png', 'utf-8');
        await writeFile(join(out, '.htaccess'), 'deny', 'utf-8');
    });

    afterEach(async () => {
        process.chdir(prevCwd);
        await rm(proj, { recursive: true, force: true });
    });

    it('borra solo lo que compiló y conserva imágenes y archivos propios', async () => {
        recordOutput(join(out, 'js', 'app.js'));
        recordOutput(join(out, 'js', 'sub', 'nested.js'));
        flushOutputManifest();

        await cleanOutputDir(out, false);

        expect(existsSync(join(out, 'js', 'app.js'))).toBe(false);
        expect(existsSync(join(out, 'js', 'sub'))).toBe(false); // quedó vacía
        expect(existsSync(join(out, 'js', 'manual.js'))).toBe(true);
        expect(existsSync(join(out, 'img', 'logo.png'))).toBe(true);
        expect(existsSync(join(out, '.htaccess'))).toBe(true);
        expect(readOutputManifest()).toEqual([]);
    });

    it('sin registro de salidas no borra nada', async () => {
        await cleanOutputDir(out, false);
        expect((await readdir(join(out, 'js'))).sort()).toEqual([
            'app.js',
            'manual.js',
            'sub',
        ]);
        expect(existsSync(join(out, 'img', 'logo.png'))).toBe(true);
    });

    it('no toca salidas registradas fuera de outDir y las mantiene en el registro', async () => {
        const fuera = join(proj, 'otro.js');
        await writeFile(fuera, 'x', 'utf-8');
        recordOutput(fuera);
        recordOutput(join(out, 'js', 'app.js'));
        flushOutputManifest();

        await cleanOutputDir(out, false);

        expect(existsSync(fuera)).toBe(true);
        expect(existsSync(join(out, 'js', 'app.js'))).toBe(false);
        expect(readOutputManifest()).toEqual(['otro.js']);
    });

    it('un outDir con prefijo común no se confunde (public vs public2)', async () => {
        const otra = join(proj, 'public2', 'a.js');
        await mkdir(join(proj, 'public2'), { recursive: true });
        await writeFile(otra, 'x', 'utf-8');
        recordOutput(otra);
        flushOutputManifest();

        await cleanOutputDir(out, false);
        expect(existsSync(otra)).toBe(true);
    });

    it('no lanza si el directorio de salida no existe', async () => {
        await expect(
            cleanOutputDir(join(proj, 'no-existe'), true),
        ).resolves.not.toThrow();
    });

    it('con primerInteraccion=false no pide confirmación aunque env.yes sea "false"', async () => {
        const originalYes = process.env.yes;
        process.env.yes = 'false';
        try {
            recordOutput(join(out, 'js', 'app.js'));
            flushOutputManifest();
            await cleanOutputDir(out, false);
            expect(existsSync(join(out, 'js', 'app.js'))).toBe(false);
        } finally {
            if (originalYes === undefined) delete process.env.yes;
            else process.env.yes = originalYes;
        }
    });
});

describe('file-watcher - getAction', () => {
    const extensionWatch = [
        { ext: 'js', action: 'compileFile' },
        { ext: 'ts', action: 'compileFile' },
        { ext: 'vue', action: 'compileFile' },
        { ext: 'css', action: 'reloadCss' },
    ];

    it('devuelve la acción configurada para la extensión del archivo', () => {
        expect(getAction('foo.ts', extensionWatch)).toBe('compileFile');
        expect(getAction('styles/main.css', extensionWatch)).toBe('reloadCss');
    });

    it('devuelve "reloadFull" para una extensión sin acción configurada', () => {
        expect(getAction('image.png', extensionWatch)).toBe('reloadFull');
    });

    it('devuelve "reloadFull" para un archivo sin extensión', () => {
        expect(getAction('Makefile', extensionWatch)).toBe('reloadFull');
    });

    it('usa la última extensión en archivos con varios puntos', () => {
        expect(getAction('component.test.ts', extensionWatch)).toBe(
            'compileFile',
        );
    });
});

describe('file-watcher - isAdditionalWatchFile', () => {
    it('devuelve false cuando no hay patrones adicionales configurados', () => {
        expect(isAdditionalWatchFile('templates/foo.twig', [])).toBe(false);
    });

    it('matchea un glob simple de patrones adicionales', () => {
        const patterns = ['./app/templates/**/*.twig'];
        expect(
            isAdditionalWatchFile('./app/templates/nested/foo.twig', patterns),
        ).toBe(true);
    });

    it('no matchea un archivo que no cumple ningún patrón', () => {
        const patterns = ['./app/templates/**/*.twig'];
        expect(isAdditionalWatchFile('./src/index.ts', patterns)).toBe(false);
    });

    it('matchea con múltiples patrones configurados', () => {
        const patterns = ['./app/templates/**/*.twig', './locales/**/*.json'];
        expect(
            isAdditionalWatchFile('./locales/en/common.json', patterns),
        ).toBe(true);
    });

    it('matchea aunque el patrón no lleve el prefijo ./', () => {
        expect(
            isAdditionalWatchFile('./app/templates/foo.twig', [
                'app/templates/**/*.twig',
            ]),
        ).toBe(true);
    });
});
