import { parseSync } from 'oxc-parser';

import { logger } from '../servicios/logger';

/** true si el nodo de nivel superior es solo de tipos: TS lo elimina al compilar. */
function esSoloTipos(n: any): boolean {
    return (
        n.type === 'EmptyStatement' ||
        n.type === 'TSTypeAliasDeclaration' ||
        n.type === 'TSInterfaceDeclaration' ||
        n.declare === true ||
        n.importKind === 'type' ||
        n.exportKind === 'type' ||
        (n.type === 'ExportNamedDeclaration' &&
            (n.declaration
                ? esSoloTipos(n.declaration)
                : !n.specifiers.length && !n.source))
    );
}

/** Nombres ligados por un patrón (`const { a, b: [c] } = …` → a, c). */
function identificadores(p: any): string[] {
    if (!p) return [];
    if (p.type === 'Identifier') return [p.name];
    if (p.type === 'ObjectPattern')
        return p.properties.flatMap((x: any) => identificadores(x.value ?? x.argument));
    if (p.type === 'ArrayPattern') return p.elements.flatMap(identificadores);
    if (p.type === 'AssignmentPattern') return identificadores(p.left);
    if (p.type === 'RestElement') return identificadores(p.argument);
    return [];
}

/**
 * Resultado de validación de integridad del código
 */
export interface IntegrityCheckResult {
    valid: boolean;
    checks: {
        size: boolean; // Verifica que el código no esté vacío
        structure: boolean; // Verifica estructura básica (paréntesis/llaves balanceados)
        exports: boolean; // Verifica que los exports se mantengan
        syntax: boolean; // Validación de sintaxis con oxc-parser
    };
    errors: string[];
    metrics: {
        duration: number;
        originalSize: number;
        processedSize: number;
        exportCount: number;
    };
}

/**
 * Opciones de validación
 */
export interface ValidationOptions {
    skipSyntaxCheck?: boolean; // Omitir validación de sintaxis (para optimizar)
    verbose?: boolean; // Logging detallado
    throwOnError?: boolean; // Lanzar error vs. solo retornar invalid
    requireDefaultExport?: boolean; // La salida debe tener `export default` (un .vue compilado es el componente)
}

/**
 * Estadísticas de validación
 */
interface ValidationStats {
    totalValidations: number;
    successfulValidations: number;
    failedValidations: number;
    cacheHits: number;
    cacheMisses: number;
    totalDuration: number;
    averageDuration: number;
}

/**
 * Sistema de validación de integridad para código compilado/transformado
 *
 * Detecta automáticamente:
 * - Código vacío después de minificación
 * - Exports eliminados por error
 * - Sintaxis inválida introducida por transformaciones
 * - Estructura de código corrupta
 *
 * Performance: <5ms por archivo (típicamente 1-3ms)
 */
export class IntegrityValidator {
    private static instance: IntegrityValidator;
    private cache = new Map<
        string,
        { result: IntegrityCheckResult; timestamp: number }
    >();
    private readonly MAX_CACHE_SIZE = 100;
    private readonly CACHE_TTL = 30 * 60 * 1000; // 30 minutos

    // Estadísticas
    private stats: ValidationStats = {
        totalValidations: 0,
        successfulValidations: 0,
        failedValidations: 0,
        cacheHits: 0,
        cacheMisses: 0,
        totalDuration: 0,
        averageDuration: 0,
    };

    private constructor() {}

    static getInstance(): IntegrityValidator {
        if (!IntegrityValidator.instance) {
            IntegrityValidator.instance = new IntegrityValidator();
        }
        return IntegrityValidator.instance;
    }

    /**
     * Valida la integridad del código procesado
     *
     * @param original - Código original antes del procesamiento
     * @param processed - Código después del procesamiento
     * @param context - Contexto de la validación (ej: "minify:file.js")
     * @param options - Opciones de validación
     * @returns Resultado detallado de la validación
     */
    validate(
        original: string,
        processed: string,
        context: string,
        options: ValidationOptions = {},
    ): IntegrityCheckResult {
        const startTime = performance.now();
        this.stats.totalValidations++;

        // Revisar cache
        const cacheKey = this.getCacheKey(context, processed);
        const cached = this.cache.get(cacheKey);
        if (cached && Date.now() - cached.timestamp < this.CACHE_TTL) {
            this.stats.cacheHits++;
            if (options.verbose) {
                logger.info(`[IntegrityValidator] Cache hit for ${context}`);
            }
            return cached.result;
        }
        this.stats.cacheMisses++;

        const errors: string[] = [];

        // Check 1: Size (más rápido, ~0.1ms)
        const sizeOk = this.checkSize(original, processed);
        if (!sizeOk) {
            errors.push('Código procesado está vacío o demasiado pequeño');
            // Early return - no tiene sentido continuar
            const result = this.createResult(
                false,
                {
                    size: false,
                    structure: false,
                    exports: false,
                    syntax: options?.skipSyntaxCheck === true, // Respetar skipSyntaxCheck incluso en early return
                },
                errors,
                original,
                processed,
                startTime,
            );

            this.handleValidationResult(result, context, options);
            return result;
        }

        // Check 2: Structure (~3ms). Un solo parseo con oxc-parser: un escáner a mano de
        // paréntesis/llaves daba falsos positivos (templates anidados en `${ }`, regex…) y
        // cualquier desbalance real ya es un error de sintaxis.
        const parseOk = this.checkSyntax(processed);
        const structureOk = parseOk;
        if (!structureOk) {
            errors.push(
                'Estructura de código inválida (paréntesis/llaves/corchetes desbalanceados)',
            );
        }

        // Check 3: Exports (~1ms)
        let exportsOk = this.checkExports(original, processed);
        if (!exportsOk) {
            errors.push(
                'Exports fueron eliminados o modificados incorrectamente',
            );
        } else if (
            options.requireDefaultExport &&
            !this.extractExports(processed).includes('default')
        ) {
            exportsOk = false;
            errors.push('Falta el export default del componente');
        }

        // Check 4: Syntax - reutiliza el parseo del check 2; skipSyntaxCheck lo da por válido
        const syntaxOk = options?.skipSyntaxCheck === true || parseOk;
        if (!syntaxOk) {
            errors.push('Código procesado contiene errores de sintaxis');
        }

        const valid = errors.length === 0;
        const result = this.createResult(
            valid,
            {
                size: sizeOk,
                structure: structureOk,
                exports: exportsOk,
                syntax: syntaxOk,
            },
            errors,
            original,
            processed,
            startTime,
        );

        // Guardar en caché
        this.saveToCache(cacheKey, result);

        // Actualizar estadísticas
        this.handleValidationResult(result, context, options);

        return result;
    }

    /**
     * Check 1: Verificar que el código no esté vacío
     */
    private checkSize(original: string, code: string): boolean {
        // Un archivo solo de tipos (interfaces, `export type`, `export {}`) queda vacío al
        // compilarse: eso no es pérdida de código.
        // Sin umbral de longitud: "export{};" (9 chars) es una salida válida. La validez real la
        // verifica checkSyntax con oxc-parser.
        return code.trim().length > 0 || !this.hasRuntimeCode(original);
    }

    /** true si `code` (JS o TS) tiene algo que sobreviva a la compilación, además de tipos. */
    private hasRuntimeCode(code: string): boolean {
        let body;
        try {
            body = parseSync('integrity-check.ts', code, { sourceType: 'module' }).program.body;
        } catch {
            return true;
        }
        return !body.every(esSoloTipos);
    }

    /**
     * Check 3: Verificar que los exports se mantengan
     */
    private checkExports(original: string, processed: string): boolean {
        const originalExports = this.extractExports(original);
        const processedExports = this.extractExports(processed);

        // Si no hay exports en el original, no hay nada que validar
        if (originalExports.length === 0) {
            return true;
        }

        // Verificar que todos los exports originales estén presentes
        for (const exp of originalExports) {
            if (!processedExports.includes(exp)) {
                return false;
            }
        }

        return true;
    }

    /**
     * Nombres exportados en runtime (el nombre público, no el local: un minificador renombra
     * `export { a as b }` a `export { t as b }`). Se parsea como TS (superconjunto de JS) y se
     * ignora lo que es solo de tipos, que TS elimina al compilar.
     */
    private extractExports(code: string): string[] {
        let body: any[];
        try {
            body = parseSync('integrity-check.ts', code, { sourceType: 'module' }).program.body;
        } catch {
            return [];
        }
        // `export { A }` de una interface/type local también desaparece al compilar
        const tiposLocales = new Set<string>();
        for (const n of body) {
            const d = n.type === 'ExportNamedDeclaration' ? n.declaration : n;
            if (d?.id?.name && esSoloTipos(d)) tiposLocales.add(d.id.name);
        }
        const nombre = (x: any): string => x?.name ?? String(x?.value);
        const exports: string[] = [];
        for (const n of body) {
            if (n.exportKind === 'type') continue;
            if (n.type === 'ExportDefaultDeclaration') exports.push('default');
            else if (n.type === 'ExportAllDeclaration')
                exports.push(n.exported ? nombre(n.exported) : '*');
            else if (n.type === 'ExportNamedDeclaration') {
                const d = n.declaration;
                if (d && !esSoloTipos(d)) {
                    if (d.type === 'VariableDeclaration')
                        for (const v of d.declarations) exports.push(...identificadores(v.id));
                    else if (d.id) exports.push(d.id.name);
                }
                for (const sp of n.specifiers ?? []) {
                    if (sp.exportKind === 'type') continue;
                    if (!n.source && tiposLocales.has(nombre(sp.local))) continue;
                    exports.push(nombre(sp.exported));
                }
            }
        }
        return [...new Set(exports)];
    }

    /**
     * Check 4: Validación de sintaxis con oxc-parser
     */
    private checkSyntax(code: string): boolean {
        try {
            const parseResult = parseSync('integrity-check.js', code, {
                sourceType: 'module',
            });

            return parseResult.errors.length === 0;
        } catch {
            // Si parseSync lanza error, la sintaxis es inválida
            return false;
        }
    }

    /**
     * Crear objeto de resultado
     */
    private createResult(
        valid: boolean,
        checks: IntegrityCheckResult['checks'],
        errors: string[],
        original: string,
        processed: string,
        startTime: number,
    ): IntegrityCheckResult {
        const duration = performance.now() - startTime;

        return {
            valid,
            checks,
            errors,
            metrics: {
                duration,
                originalSize: original.length,
                processedSize: processed.length,
                exportCount: this.extractExports(processed).length,
            },
        };
    }

    /**
     * Manejar resultado de validación (estadísticas, logging, errores)
     */
    private handleValidationResult(
        result: IntegrityCheckResult,
        context: string,
        options: ValidationOptions,
    ): void {
        // Actualizar estadísticas
        if (result.valid) {
            this.stats.successfulValidations++;
        } else {
            this.stats.failedValidations++;
        }

        this.stats.totalDuration += result.metrics.duration;
        this.stats.averageDuration =
            this.stats.totalDuration / this.stats.totalValidations;

        // Logging
        if (options.verbose) {
            if (result.valid) {
                logger.info(
                    `[IntegrityValidator] ✓ ${context} - ` +
                        `${result.metrics.duration.toFixed(2)}ms - ` +
                        `${result.metrics.originalSize} → ${result.metrics.processedSize} bytes`,
                );
            } else {
                logger.error(
                    `[IntegrityValidator] ✗ ${context} - ` +
                        `Failed: ${result.errors.join(', ')}`,
                );
            }
        }

        // Lanzar error si está configurado
        if (!result.valid && options.throwOnError) {
            throw new Error(
                `Integrity validation failed for ${context}: ${result.errors.join(', ')}`,
            );
        }
    }

    /**
     * Generar clave de caché
     */
    private getCacheKey(context: string, code: string): string {
        // Hash simple pero rápido
        const hash = this.hashCode(code);
        return `${context}:${hash}`;
    }

    /**
     * Hash simple para cache
     */
    private hashCode(str: string): string {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = (hash << 5) - hash + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString(36);
    }

    /**
     * Guardar en caché con LRU eviction
     */
    private saveToCache(key: string, result: IntegrityCheckResult): void {
        // LRU eviction
        if (this.cache.size >= this.MAX_CACHE_SIZE) {
            const firstKey = this.cache.keys().next().value;
            if (firstKey) {
                this.cache.delete(firstKey);
            }
        }

        this.cache.set(key, { result, timestamp: Date.now() });
    }

    /**
     * Obtener estadísticas de validación
     */
    getStats(): ValidationStats {
        return { ...this.stats };
    }

    /**
     * Limpiar caché
     */
    clearCache(): void {
        this.cache.clear();
    }

    /**
     * Resetear estadísticas
     */
    resetStats(): void {
        this.stats = {
            totalValidations: 0,
            successfulValidations: 0,
            failedValidations: 0,
            cacheHits: 0,
            cacheMisses: 0,
            totalDuration: 0,
            averageDuration: 0,
        };
    }
}

// Export singleton instance
export const integrityValidator = IntegrityValidator.getInstance();
