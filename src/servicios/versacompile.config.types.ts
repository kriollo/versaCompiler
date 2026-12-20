import type { Plugin } from '../compiler/pipeline/types.js';

export type LinterConfig = {
    name: string;
    bin: string;
    configFile: string;
    fix?: boolean;
    paths?: string[];
};

export type BundlerEntry = {
    name: string;
    fileInput: string;
    fileOutput: string;
};

export type VersaConfig = {
    root: string;
    build: {
        outDir: string;
        bundlers?: BundlerEntry[] | false;
    };
    resolve: {
        alias: Record<string, string | string[]>;
    };
    server?: {
        proxyUrl?: string;
        assetsOmit?: boolean;
        watch?: {
            additional?: string[];
        };
    };
    watch?: {
        additional?: string[];
    };
    /** Plugins del pipeline (`onLoad`, `onTransform`, `onHotUpdate`...). Ver `Plugin`. */
    plugins?: Plugin[];
    tsconfig?: string;
    tailwindConfig?:
        | {
              bin: string;
              input: string;
              output: string;
          }
        | false;
    linter?: LinterConfig[] | false;
    typeCheckOptions?: {
        maxWorkers?: number;
    };
    /**
     * Controla la inyección del shim HMR en archivos compilados.
     * Establecer en `false` para deshabilitar globalmente (ej. builds de librería Node.js).
     * Para excluir archivos individuales usa `hmrExclude`.
     * @default true
     */
    hmr?: boolean;
    /**
     * Reemplazos en tiempo de compilación. Cada valor es una expresión JS:
     * `{ __APP_VERSION__: JSON.stringify('1.2.0'), __DEBUG__: 'false' }`.
     * Para variables por entorno usa archivos `.env` con prefijo `VERSA_` y
     * léelas con `import.meta.env.VERSA_*`.
     */
    define?: Record<string, string>;
    /**
     * Activa la compilación en modo Vapor de Vue 3.6 para todos los SFC con
     * `<script setup>` o solo `<template>` (requiere `vue >= 3.6` instalado en
     * el proyecto). Los SFC con `<script setup vapor>` / `<template vapor>` se
     * compilan en Vapor aunque esta opción esté desactivada.
     * En Vapor el runtime de `vue` resuelto es `vue.runtime-with-vapor.esm-browser.js`
     * (incluye VDOM y Vapor) y la app debe montarse con `createVaporApp`.
     * @default false
     */
    vapor?: boolean;
    /**
     * En `--prod`, copia a `<outDir>/vendor/` los archivos de `node_modules`
     * que importa el proyecto y reescribe los imports hacia ahí, para no tener
     * que desplegar `node_modules`. Con `false` se mantiene `/node_modules/...`.
     * @default true
     */
    vendor?: boolean;
    /**
     * Lista de patrones de archivos de **salida** que no recibirán el shim HMR.
     * Útil cuando un archivo compilado se carga con `<script src="...">` en lugar
     * de `<script type="module" src="...">`, evitando el error:
     * `SyntaxError: Cannot use 'import.meta' outside a module`
     *
     * El resto de archivos sigue recibiendo HMR normalmente.
     *
     * Acepta nombres de archivo (`'early-init.js'`), sufijos de ruta
     * (`'js/early-init.js'`) o patrones glob simples (`'*.legacy.js'`).
     * @example ['early-init.js', 'vendor.js']
     * @default []
     */
    hmrExclude?: string[];
};

export const defineConfig = (config: VersaConfig) => config;
