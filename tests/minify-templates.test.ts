// Los globals (describe, it, expect) están disponibles gracias a vitest.config.ts
import {
    detectContentType,
    minifyTemplate,
} from '../src/compiler/minifyTemplate';

import { describe, it, expect } from 'vitest';

describe('minifyTemplate - Sistema de detección automática', () => {
    describe('detectContentType', () => {
        it('debe detectar contenido CSS correctamente', () => {
            const cssContent = `
                body { color: red; }
                .class { margin: 10px; }
            `;
            expect(detectContentType(cssContent)).toBe('css');
        });

        it('debe detectar contenido HTML correctamente', () => {
            const htmlContent = `<div class="test"><p>Hello</p></div>`;
            expect(detectContentType(htmlContent)).toBe('html');
        });

        it('debe detectar contenido mixto (CSS + HTML)', () => {
            const mixedContent = `<style>body { color: red; }</style>`;
            expect(detectContentType(mixedContent)).toBe('mixed');
        });

        it('debe devolver unknown para código TypeScript', () => {
            const tsCode = 'function test<T>(value: T): T { return value; }';
            expect(detectContentType(tsCode)).toBe('unknown');
        });

        it('debe devolver unknown para contenido no identificable', () => {
            const plainText = 'Just a simple string';
            expect(detectContentType(plainText)).toBe('unknown');
        });
    });

    describe('minifyTemplate - Integración completa', () => {
        it('debe minificar template string CSS sin tag (caso vuejs.ts línea 405)', async () => {
            const code = `
                styleTag.innerHTML = \`
                    body {
                        color: red;
                        margin: 10px;
                    }
                    .class {
                        padding: 20px;
                    }
                \`;
            `;

            const result = await minifyTemplate(code, 'test.js');

            expect(result.error).toBeNull();
            expect(result.code).not.toContain('__VERSA_TEMP__');
            expect(result.code.length).toBeLessThan(code.length);
            expect(result.code).toContain('color:red');
            expect(result.code).toContain('margin:10px');
        });

        it('debe manejar template strings con expressions', async () => {
            const code = `
                const styles = \`
                    body {
                        color: \${color};
                        margin: \${spacing}px;
                    }
                \`;
            `;

            const result = await minifyTemplate(code, 'test.js');

            expect(result.error).toBeNull();
            expect(result.code).not.toContain('__VERSA_TEMP__');
            // Verificar que las expressions no se pierdan
            expect(result.code).toMatch(/\$\{color\}/);
            expect(result.code).toMatch(/\$\{spacing\}/);
        });

        it('debe skip archivos de tipos TypeScript', async () => {
            const code = 'declare module "test" { export type Foo<T> = T; }';
            const result = await minifyTemplate(code, 'vue-types-setup.ts');

            expect(result.error).toBeNull();
            expect(result.code).toBe(code);
        });

        it('HTML: la indentación pasa a un espacio, se quitan comentarios y las ${} quedan intactas', async () => {
            const code = [
                'el.innerHTML = `',
                '    <div class="caja">',
                '        <!-- aviso -->',
                '        <span>${nombre}</span>  <b>${`anidado ${x}`}</b>',
                '    </div>',
                '`;',
            ].join('\n');
            const result = await minifyTemplate(code, 'test.js');
            expect(result.code).toBe(
                'el.innerHTML = ` <div class="caja"> <span>${nombre}</span>  <b>${`anidado ${x}`}</b> </div> `;',
            );
        });

        it('no toca <pre>/<textarea> ni texto que solo parece un template (comentario o string)', async () => {
            const pre =
                'el.innerHTML = `<pre>\n  a\n    b\n</pre><div>x</div>`;';
            expect((await minifyTemplate(pre, 'a.js')).code).toBe(pre);
            const falso =
                "// el.innerHTML = `\n  <div>\n  </div>`\nconst s = '`<div>\\n   </div>`';";
            expect((await minifyTemplate(falso, 'b.js')).code).toBe(falso);
        });

        it('debe skip archivos sin backticks', async () => {
            const code = 'const x = 42; function test() { return x; }';
            const result = await minifyTemplate(code, 'test.js');

            expect(result.error).toBeNull();
            expect(result.code).toBe(code);
        });
    });
});
