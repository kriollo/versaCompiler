import { env } from 'node:process';

import { afterEach, describe, expect, it } from 'vitest';

import {
    getOptimizedAliasPath,
    resetModuleResolutionOptimizer,
} from '../src/compiler/module-resolution-optimizer';

describe('module-resolution-optimizer - cambio de configuración', () => {
    const original = { alias: env.PATH_ALIAS, dist: env.PATH_DIST };

    afterEach(() => {
        if (original.alias === undefined) delete env.PATH_ALIAS;
        else env.PATH_ALIAS = original.alias;
        if (original.dist === undefined) delete env.PATH_DIST;
        else env.PATH_DIST = original.dist;
        resetModuleResolutionOptimizer();
    });

    it('al cambiar los alias (config recargada en --watch) no usa el índice anterior', () => {
        env.PATH_DIST = 'public';
        env.PATH_ALIAS = JSON.stringify({ '@/*': ['src'] });
        expect(getOptimizedAliasPath('@/js/a')).toBe('/public/js/a');

        env.PATH_ALIAS = JSON.stringify({ '~/*': ['src'] });
        expect(getOptimizedAliasPath('@/js/a')).toBeNull();
        expect(getOptimizedAliasPath('~/js/a')).toBe('/public/js/a');
    });
});
