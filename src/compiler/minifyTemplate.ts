import { parseSync } from 'oxc-parser';

import { logger } from '../servicios/logger';

import { integrityValidator } from './integrity-validator';

/**
 * Minifica (en --prod) el HTML y el CSS que viven en template strings (`innerHTML = \`...\``, `html\`...\``,
 * alertas…). Los .vue no pasan por aquí con HTML: su template ya es una función de render.
 *
 * Se recorren los template literals reales del AST (no texto que parezca uno dentro de un comentario o un
 * string) y solo se tocan sus partes literales, nunca las `${expresiones}`:
 * - HTML: la indentación y los saltos de línea pasan a un espacio y se quitan los comentarios. No se borra el
 *   espacio entre etiquetas: así se ve igual que antes (el navegador ya colapsa espacios seguidos).
 * - CSS: se quitan comentarios y espacios alrededor de `{ } : ; , > + ~`.
 * Un literal con `<pre>`, `<textarea>` o `white-space` no se toca: ahí los espacios son contenido.
 */

/**
 * Detecta el tipo de contenido de un template string
 * @returns 'css' | 'html' | 'mixed' | 'unknown'
 */
const detectContentType = (content: string): string => {
    // Sin las ${expresiones}, para no confundir su código con el contenido
    const cleanContent = content.replace(/\$\{[^}]+\}/g, '');

    const hasCSSBraces =
        cleanContent.includes('{') && cleanContent.includes('}');
    const hasCSSProperties = /[a-z-]+\s*:\s*[^;]+;/.test(cleanContent);
    const hasMediaQueries = /@media|@keyframes|@import/.test(cleanContent);
    const isCSSLike = hasCSSBraces && (hasCSSProperties || hasMediaQueries);

    // Código TypeScript con genéricos (`<T>`) no es HTML
    const hasTypeScriptSyntax =
        /\b(function|const|let|var|interface|type|declare|export|import)\b/.test(
            cleanContent,
        );
    const hasTypeScriptGenerics = /<[A-Z][^>]*>|<\{/.test(cleanContent);
    if (hasTypeScriptSyntax && hasTypeScriptGenerics) {
        return 'unknown';
    }

    // Etiquetas HTML reales (no genéricos de TypeScript)
    const isHTMLLike =
        /<(div|span|p|a|button|input|form|table|ul|ol|li|h[1-6]|section|article|nav|header|footer|main|aside|style|script)[^>]*>/i.test(
            cleanContent,
        ) ||
        /<\/(div|span|p|a|button|input|form|table|ul|ol|li|h[1-6]|section|article|nav|header|footer|main|aside|style|script)>/i.test(
            cleanContent,
        );

    if (isCSSLike && isHTMLLike) return 'mixed';
    if (isCSSLike) return 'css';
    if (isHTMLLike) return 'html';
    return 'unknown';
};

const minifyHtmlPart = (raw: string): string =>
    raw.replace(/<!--[\s\S]*?-->/g, '').replace(/\s*\n\s*/g, ' ');

const minifyCssPart = (raw: string): string =>
    raw
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\s+/g, ' ')
        .replace(/\s*([{}:;,>+~])\s*/g, '$1')
        .replace(/;}/g, '}');

interface Quasi {
    start: number;
    end: number;
    value: { raw: string };
}

function collectTemplateLiterals(node: unknown, out: Quasi[][]): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        for (const child of node) collectTemplateLiterals(child, out);
        return;
    }
    const n = node as Record<string, unknown>;
    if (n.type === 'TemplateLiteral') out.push(n.quasis as Quasi[]);
    for (const key in n) {
        if (key !== 'parent') collectTemplateLiterals(n[key], out);
    }
}

/** El código con el HTML/CSS de sus template literals minificado (si no parsea: el original). */
function minifyLiterals(code: string, fileName: string): string {
    const { program, errors } = parseSync(fileName, code, {
        sourceType: 'module',
        lang: 'js',
    });
    if (errors.length) return code;

    const literals: Quasi[][] = [];
    collectTemplateLiterals(program, literals);

    const replacements: { start: number; end: number; value: string }[] = [];
    for (const quasis of literals) {
        // Las ${expresiones} no cuentan como contenido
        const content = quasis.map(q => q.value.raw).join('\u0000');
        if (content.trim().length < 10) continue;
        if (/<pre\b|<textarea\b|white-space/i.test(content)) continue;
        const type = detectContentType(content);
        const minify =
            type === 'html' || type === 'mixed'
                ? minifyHtmlPart
                : type === 'css'
                  ? minifyCssPart
                  : null;
        if (!minify) continue;
        for (const q of quasis) {
            const raw = code.slice(q.start, q.end);
            const value = minify(raw);
            if (value !== raw) {
                replacements.push({ start: q.start, end: q.end, value });
            }
        }
    }

    replacements.sort((a, b) => b.start - a.start);
    let result = code;
    for (const r of replacements) {
        result = result.slice(0, r.start) + r.value + result.slice(r.end);
    }
    return result;
}

const minifyTemplate = async (data: string, fileName: string) => {
    try {
        // Sin backticks no hay template strings
        if (fileName.endsWith('.d.ts') || !data.includes('`')) {
            return { code: data, error: null };
        }

        const finalCode = minifyLiterals(data, fileName);

        if (process.env.CHECK_INTEGRITY === 'true') {
            const validation = integrityValidator.validate(
                data,
                finalCode,
                `minifyTemplate:${fileName}`,
                {
                    skipSyntaxCheck: true,
                    verbose: process.env.VERBOSE === 'true',
                    // Un falso positivo solo renuncia a minificar este archivo, no tumba el build
                    throwOnError: false,
                },
            );
            if (!validation.valid) {
                logger.warn(
                    `⚠️  Validación de integridad fallida para template ${fileName}: ${validation.errors.join(', ')}`,
                );
                logger.warn(`   Usando template original sin minificar`);
                return { code: data, error: null };
            }
        }

        return { code: finalCode, error: null };
    } catch (error) {
        logger.warn(
            `[MinifyTemplate] Error minificando plantilla ${fileName}:`,
            error,
        );
        return { code: data, error };
    }
};

export { detectContentType, minifyTemplate };
