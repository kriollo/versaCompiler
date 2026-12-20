import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));

describe('dependencias publicadas', () => {
    it('vue es peerDependency opcional (cada proyecto usa su Vue), no dependencia', () => {
        expect(pkg.dependencies.vue).toBeUndefined();
        expect(pkg.peerDependencies.vue).toBe('^3.5.0');
        expect(pkg.peerDependenciesMeta.vue.optional).toBe(true);
        expect(pkg.devDependencies.vue).toBeDefined();
    });

    it('lo que Node ya trae no se instala como dependencia', () => {
        for (const dep of ['fs-extra', 'execa', 'get-port']) {
            expect(pkg.dependencies[dep], dep).toBeUndefined();
        }
    });
});
