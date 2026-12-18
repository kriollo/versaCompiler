import { env } from 'node:process';

import { logger } from '../servicios/logger';

import { OxlintNode } from './../wrappers/oxlint-node';

// Tipos para el servicio de linting
export interface LinterResult {
    success: boolean;
    oxlintResult?: any;
    message: string;
    errorCount: number;
    warningCount: number;
    duration: number;
}

export interface LinterConfig {
    bin?: string;
    configFile?: string;
    fix?: boolean;
    oxlintConfig?: any;
    paths?: string[];
}

export async function OxLint(oxlintConfig: LinterConfig = {}) {
    try {
        if (!oxlintConfig || !oxlintConfig.bin) {
            // configFile es opcional si Oxlint lo encuentra por defecto
            logger.warn(
                '⚠️ Oxlint no se ejecutará: falta la propiedad "bin" en la configuración.',
            );
            return false; // O un resultado que indique fallo/no ejecución
        }

        const oxlintRunner = new OxlintNode({
            binPath: oxlintConfig.bin, // Usar bin de LinterConfig
            configFile: oxlintConfig.configFile, // Usar configFile de LinterConfig
            fix: oxlintConfig.fix || false,
            formats: ['json'], // Mantener json para parseo consistente si es necesario
            tsconfigPath: env.tsconfigFile || './tsconfig.json', // Esto es específico de OxlintNode
            // ... cualquier otra opción específica de oxlintConfig.oxlintConfig
            ...oxlintConfig.oxlintConfig,
        });

        const targetPaths = oxlintConfig.paths || [env.PATH_SOURCE || './src']; // Usar paths de LinterConfig
        return await oxlintRunner.run(targetPaths);
    } catch (err) {
        logger.error('❌ :Error al compilar OxLint:', err);
        throw err;
    }
}
