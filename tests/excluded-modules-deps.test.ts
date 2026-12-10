import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { EXCLUDED_MODULES } from '../src/utils/excluded-modules';

// versaCompiler se compila a sí mismo: una dependencia de runtime que no está en EXCLUDED_MODULES se reescribe a
// /node_modules/... (ruta de navegador) y el paquete publicado no carga (pasó con @volar/typescript en 3.1.0).
describe('EXCLUDED_MODULES cubre las dependencias de runtime', () => {
    it('cada dependencia de package.json está excluida de la resolución', () => {
        const { dependencies } = JSON.parse(
            readFileSync('package.json', 'utf-8'),
        ) as {
            dependencies: Record<string, string>;
        };
        // vue lo resuelve el propio compilador para el código de los proyectos (vue/compiler-sfc sí está excluido)
        const faltan = Object.keys(dependencies).filter(
            d => d !== 'vue' && !EXCLUDED_MODULES.has(d),
        );
        expect(faltan).toEqual([]);
    });
});
