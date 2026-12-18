import { readFileSync } from 'node:fs';

import {
    DiagnosticCategory,
    flattenDiagnosticMessage,
    type Diagnostic,
} from 'typescript/sync';

/**
 * Información de error limpia y estructurada para TypeScript
 */
export interface CleanTypeScriptError {
    file: string;
    message: string;
    severity: 'error' | 'warning' | 'info';
    help: string;
    /** Línea 1-indexed ya remapeada al archivo original (solo si se pudo calcular con precisión) */
    line?: number;
    /** Columna 1-indexed (solo si se pudo calcular con precisión) */
    column?: number;
}

/**
 * Configuración para el formato de mensajes de error
 */
export interface ErrorDisplayConfig {
    verbose: boolean;
    showContext: boolean;
    showSuggestions: boolean;
}

/**
 * Información sobre la extracción de script de archivos Vue
 * Permite mapear posiciones del código extraído al archivo original
 */
export interface ScriptExtractionInfo {
    /** Línea donde inicia el tag <script> en el archivo original (1-indexed) */
    startLine: number;
    /** Contenido del script extraído */
    content: string;
    /** Código fuente original completo (solo cuando hay errores) */
    originalData?: string;
}

/**
 * Parsea errores de TypeScript y los convierte a un formato limpio
 * que incluye solo: archivo, mensaje, severidad y ubicación como ayuda
 * 🚀 OPTIMIZADO: Sin split preventivo, sin enhance - solo lo esencial para máxima velocidad
 * @param scriptInfo - Información de extracción de script para archivos Vue (opcional)
 */
export function parseTypeScriptErrors(
    diagnostics: readonly Diagnostic[],
    fileName: string,
    sourceCode?: string,
    scriptInfo?: ScriptExtractionInfo,
): CleanTypeScriptError[] {
    return diagnostics.map(diagnostic => {
        // Extraer mensaje básico sin enhance (más rápido)
        const message = flattenDiagnosticMessage(diagnostic, '\n');

        const cleanedMessage = cleanErrorMessage(message); // Determinar la severidad
        let severity: 'error' | 'warning' | 'info';
        switch (diagnostic.category) {
            case DiagnosticCategory.Error:
                severity = 'error';
                break;
            case DiagnosticCategory.Warning:
                severity = 'warning';
                break;
            default:
                severity = 'info';
                break;
        } // Construir información de ubicación limpia
        let help = `Código TS${diagnostic.code}`;
        let resolvedLine: number | undefined;
        let resolvedColumn: number | undefined;

        if (diagnostic.fileName && diagnostic.pos !== undefined) {
            // TS 7 ya entrega línea/columna 0-indexed del archivo fuente
            if (diagnostic.startPosition) {
                // Ajustar línea si es un archivo Vue con script extraído
                const adjustedLine = scriptInfo
                    ? diagnostic.startPosition.line + scriptInfo.startLine
                    : diagnostic.startPosition.line + 1;
                resolvedLine = adjustedLine;
                resolvedColumn = diagnostic.startPosition.character + 1;
                help += ` | Línea ${adjustedLine}, Columna ${resolvedColumn}`;
            } else {
                // Fallback: calcular posición y mostrar snippet de código
                try {
                    // Para archivos Vue con sourceCode, extraer el snippet del código compilado
                    if (scriptInfo && sourceCode) {
                        const compiledLines = sourceCode.split('\n');
                        const { line: compiledLine, column } =
                            getLineAndColumnFromOffset(
                                compiledLines,
                                diagnostic.pos,
                            );

                        // Extraer la línea donde está el error
                        const errorLine =
                            compiledLines[compiledLine - 1]?.trim() || '';

                        // Truncar si es muy largo, centrando en el punto del error
                        const maxSnippetLength = 80;

                        let snippet = errorLine;
                        if (snippet.length > maxSnippetLength) {
                            // Tomar alrededor del punto del error
                            const start = Math.max(0, column - 40);
                            const end = Math.min(snippet.length, column + 40);
                            snippet =
                                (start > 0 ? '...' : '') +
                                snippet.substring(start, end) +
                                (end < snippet.length ? '...' : '');
                        }

                        // Para archivos Vue, mostrar snippet para buscar
                        help += ` | Buscar en archivo: "${snippet}"`;
                    } else {
                        // No es Vue o no tenemos sourceCode, usar el archivo directamente
                        const content = readFileSync(fileName, 'utf-8');
                        const lines = content.split('\n');
                        const { line, column } = getLineAndColumnFromOffset(
                            lines,
                            diagnostic.pos,
                        );
                        help += ` | Línea ${line}, Columna ${column}`;
                    }
                } catch {
                    // Último fallback: solo mostrar posición
                    help += ` | Posición ${diagnostic.pos}`;
                }
            }
        }
        return {
            file: fileName,
            message: cleanedMessage,
            severity,
            help,
            line: resolvedLine,
            column: resolvedColumn,
        };
    });
}

/**
 * Calcula línea y columna desde un offset de caracteres
 * @param lines - Array de líneas ya procesadas (para evitar múltiples splits)
 * @param offset - Posición del carácter
 */
function getLineAndColumnFromOffset(
    lines: string[],
    offset: number,
): { line: number; column: number } {
    let currentOffset = 0;
    let line = 1;
    let column = 1;

    for (let i = 0; i < lines.length; i++) {
        const currentLine = lines[i];
        if (currentLine === undefined) continue;

        const lineLength = currentLine.length + 1; // +1 para el \n
        if (currentOffset + lineLength > offset) {
            line = i + 1;
            column = offset - currentOffset + 1;
            break;
        }

        currentOffset += lineLength;
    }

    return { line, column };
}

/**
 * Limpia el mensaje de error eliminando información redundante
 */
function cleanErrorMessage(message: string): string {
    return (
        message
            // Remover prefijos verbosos
            .replace(/^error TS\d+:\s*/i, '')
            // Remover información de archivo duplicada al inicio
            .replace(/^.*\.ts\(\d+,\d+\):\s*/, '')
            // Limpiar espacios múltiples
            .replace(/\s+/g, ' ')
            .trim()
    );
}

/**
 * Crea un mensaje de error unificado para errores múltiples
 */
export function createUnifiedErrorMessage(
    errors: CleanTypeScriptError[],
): string {
    if (errors.length === 0) {
        return 'Error de TypeScript desconocido';
    }
    if (errors.length === 1) {
        const error = errors[0];
        if (error) {
            return `${error.message}\n  └─ ${error.help}`;
        }
        return 'Error de TypeScript desconocido';
    }

    const errorCount = errors.filter(e => e.severity === 'error').length;
    const warningCount = errors.filter(e => e.severity === 'warning').length;

    // Mostrar hasta los primeros 10 errores con detalles
    const maxErrorsToShow = 10;
    const errorsToShow = errors.slice(0, maxErrorsToShow);
    const hasMoreErrors = errors.length > maxErrorsToShow;

    let result = '';

    // Agregar resumen
    let summary = '';
    if (errorCount > 0) {
        summary += `${errorCount} error${errorCount > 1 ? 'es' : ''}`;
    }
    if (warningCount > 0) {
        if (summary) summary += ', ';
        summary += `${warningCount} advertencia${warningCount > 1 ? 's' : ''}`;
    }

    result += `TypeScript: ${summary} encontrado${errorCount + warningCount > 1 ? 's' : ''}:\n\n`;

    // Agregar detalles de cada error
    errorsToShow.forEach((error, index) => {
        const icon =
            error.severity === 'error'
                ? '❌'
                : error.severity === 'warning'
                  ? '⚠️'
                  : 'ℹ️';
        result += `${icon} ${error.message}\n`;
        result += `   └─ ${error.help}\n`;
        if (index < errorsToShow.length - 1) result += '\n';
    });

    // Si hay más errores, indicarlo
    if (hasMoreErrors) {
        const remainingCount = errors.length - maxErrorsToShow;
        result += `\n... y ${remainingCount} error${remainingCount > 1 ? 'es' : ''} más`;
    }

    return result;
}

/**
 * Crea un mensaje de error simplificado para modo normal
 */
export function createSimpleErrorMessage(
    diagnostics: readonly Diagnostic[],
    _fileName: string,
): string {
    if (diagnostics.length === 0) return '';

    const firstDiagnostic = diagnostics[0];
    if (!firstDiagnostic) return '';
    const message = flattenDiagnosticMessage(firstDiagnostic, '\n');

    // Extraer solo la primera línea del mensaje para simplicidad
    const simplifiedMessage = message.split('\n')[0];
    let location = '';
    if (firstDiagnostic.startPosition) {
        location = ` (línea ${firstDiagnostic.startPosition.line + 1})`;
    }

    const errorCount = diagnostics.length;
    const countText = errorCount > 1 ? ` (+${errorCount - 1} más)` : '';

    return `${simplifiedMessage}${location}${countText}`;
}

/**
 * Crea un mensaje de error detallado para modo verbose
 */
export function createDetailedErrorMessage(
    diagnostics: readonly Diagnostic[],
    fileName: string,
    sourceCode?: string,
): string {
    const cleanErrors = parseTypeScriptErrors(
        diagnostics,
        fileName,
        sourceCode,
    );
    return createUnifiedErrorMessage(cleanErrors);
}

/**
 * Registra errores de TypeScript en el inventario usando el parser limpio
 */
export function registerCleanTypeScriptErrors(
    diagnostics: readonly Diagnostic[],
    fileName: string,
    registerInventoryError: (
        file: string,
        message: string,
        severity: string,
        help?: string,
    ) => void,
): void {
    const cleanErrors = parseTypeScriptErrors(diagnostics, fileName);

    cleanErrors.forEach(error => {
        registerInventoryError(
            error.file,
            error.message,
            error.severity,
            error.help,
        );
    });
}

/** Errores ya serializados por el worker de tipos (línea y columna del archivo fuente) en el formato del reporte. */
export function cleanErrorsFromPlain(
    diagnostics: {
        code: number;
        message: string;
        line?: number;
        column?: number;
    }[],
    fileName: string,
): CleanTypeScriptError[] {
    return diagnostics.map(d => ({
        file: fileName,
        message: cleanErrorMessage(d.message),
        severity: 'error',
        help:
            d.line === undefined
                ? `Código TS${d.code}`
                : `Código TS${d.code} | Línea ${d.line}, Columna ${d.column}`,
        line: d.line,
        column: d.column,
    }));
}
