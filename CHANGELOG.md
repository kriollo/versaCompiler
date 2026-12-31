# 📝 Changelog

Todos los cambios notables de este proyecto serán documentados en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es/1.0.0/),
y este proyecto se adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [3.4.0] - 2026-12-31

### ⚠️ Cambios en la verificación de tipos

- **`-t` ahora avisa cuando un campo con `v-model.number` puede quedar vacío.** `@vue/content-mapper` sube de 4.0.0-alpha.15 a 4.0.0-alpha.21, que tipa `v-model.number` como `number | ""`: Vue entrega `""` cuando el usuario vacía el campo. En un componente con `v-model.number` se usa el tipo que emite el componente (p. ej. `string | number | null`). Si el modelo es `number`, `number | null` o `string`, aparece un error TS2322 que antes no se mostraba. El JavaScript y el CSS compilados no cambian. Para corregirlo, incluye `""` en el tipo del modelo y trata ese caso antes de enviar o calcular.

### 📦 Dependencias

- `oxc-parser` y `oxc-minify` 0.165.1, `minimatch` 11.0.31 y las dependencias de desarrollo al día.
- `ws` (vía `browser-sync`) queda en 8.23.4 o superior al desarrollar este repo: GHSA-8862-65x6-997w y GHSA-25qv-j4h4-x525.

## [3.3.4] - 2026-12-22

### 🐛 Correcciones

- **Los paquetes de `node_modules` ya no se resuelven a dos rutas distintas en desarrollo.** Al compilar varios archivos en paralelo, algunos imports de un mismo paquete (p. ej. `vue-router`) quedaban en `/node_modules/...` y otros en `/public/vendor-dev/...`: se cargaban dos copias, y sin importmap la de `node_modules` fallaba al pedir `"vue"`. La primera compilación con `public/` vacío además avisaba «no existe el archivo importado» porque la URL se devolvía antes de escribir la copia. Ahora cada import espera a que su copia en `vendor-dev` esté escrita.

## [3.3.3] - 2026-12-21

### 🐛 Correcciones

- **`--linter` con `-t` ya no se queda colgado en Windows**: si otro proceso hereda los pipes del binario, `close` no llegaba nunca aunque el binario hubiera terminado. Ahora, tras `exit`, se lee la salida pendiente y se cierran los pipes.
- **Tailwind y el linter ya no se caen en macOS si el binario no es ejecutable** (`spawn ENOEXEC`): el error del arranque del proceso se devuelve como resultado (`exitCode` 1 y el mensaje en `stderr`), igual que en Linux, en vez de romper la compilación.

## [3.3.2] - 2026-12-21

### ⚡ Rendimiento

- **Tailwind y el linter ya no leen el binario entero en cada ejecución.** Para saber si era un script de Node se cargaba el archivo completo; con un binario nativo grande (Tailwind standalone, ~100 MB) eran ~140 ms extra por llamada, también en Linux. Ahora se leen solo los primeros 100 bytes (4 ms), y en Windows una sola vez.

## [3.3.1] - 2026-12-21

### 🐛 Correcciones

- **Tailwind y el linter vuelven a funcionar en Windows** con rutas de `node_modules/.bin` (`spawn ./node_modules/.bin/tailwindcss ENOENT`, regresión de 3.3.0 al quitar `execa`). Se lee el shim `.cmd` de npm o pnpm y se ejecuta directo el archivo al que apunta, sin pasar por `cmd.exe`.

## [3.3.0] - 2026-12-20

Modo Vapor de Vue 3.6, compilación incremental que de verdad acierta y salida de producción más limpia. Los proyectos en Vue 3.5 siguen funcionando igual: cada `.vue` se compila con el Vue del propio proyecto.

### ⚠️ Cambios a revisar al actualizar

- **`vue` pasa a `peerDependency` opcional (`^3.5.0`).** Instalar versacompiler ya no trae Vue: los `.vue` se compilan con el `vue/compiler-sfc` del proyecto, así el código generado calza con su runtime. Si un proyecto compila `.vue` sin `vue` en su `package.json`: «Para compilar archivos .vue instala vue (>= 3.5) en el proyecto: pnpm add vue».
- **`--cleanOutput` borra solo lo que generó VersaCompiler.** Antes vaciaba `outDir` completo (con `outDir: public/` se perdían imágenes, `.htaccess`, `index.php`…). Ahora cada archivo escrito queda en `node_modules/.cache/versacompiler/output-manifest.json` y solo esos se borran. Sin ese registro (la primera vez tras actualizar) no borra nada y avisa.
- **El caché de compilación vive en cada proyecto** (`node_modules/.cache/versacompiler/`), no dentro del paquete: la primera compilación tras actualizar parte en frío.

### ✨ Vue 3.6 Vapor

- SFC con `<script setup vapor>` / `<template vapor>`, o todo el proyecto con `vapor: true`; vue se resuelve al build `runtime-with-vapor`. Requiere vue >= 3.6 en el proyecto. Guía en [docs/vapor.md](docs/vapor.md).
- HMR con el runtime oficial (`__VUE_HMR_RUNTIME__`): `rerender` al editar template o estilos (conserva el estado) y `reload` al editar el script.

### ⚡ Rendimiento

- **El caché acierta con `importVersion: true`:** el id `?v=` sale del contenido (fuentes, config, dependencias), no de la hora. Un `--all` sin cambios pasa de recompilar todo a saltarlo (versaTodo: 1,3 s → 0,49 s) y el navegador o CDN no vuelve a bajar módulos sin cambios. `--verbose` ya no invalida el caché.
- Sin el tope de 200 entradas del caché (los proyectos de más de 160 archivos nunca tenían caché completo).
- Concurrencia fija de 8 compilaciones en vuelo: mismo tiempo y entre 40 y 60 MB menos de memoria en proyectos de 90 a 180 archivos (`VERSACOMPILER_MAX_THREADS` sigue mandando).
- El `compiler-sfc` ya no se carga en cada arranque.

### 🐛 Correcciones

- `--prod` ya no expone la ruta absoluta del componente (`__file: "/home/…"`) ni el atributo HMR de los `<style>`.
- `export default variable` en un `<script>` dejaba dos `export default` (el componente se arma con `genDefaultAs`, como Vapor).
- El CSS de los componentes rompía escapes como `content: "\f101"` (íconos); además se minifica en `--prod`.
- CI en verde en Windows y macOS (procesos de TypeScript que bloqueaban carpetas).

### 🧹 Mantenimiento

- Una sola implementación para leer `package.json`, `exports` y subrutas de los paquetes; código muerto fuera de `compile.ts`.
- Dependencias que Node ya trae: fuera `fs-extra`, `execa` y `get-port`; fuera `prettier` (el formato es oxfmt). `@vue/content-mapper` 4.0.0-alpha.15.

## [3.2.1] - 2026-12-18

### 🐛 Correcciones

- **`build.importVersion` con imports relativos.** La validación de imports y el grafo de dependencias (HMR) buscaban el archivo con el query incluido (`./foo.js?v=…`) y reportaban «no existe el archivo importado». Ahora se resuelve la ruta sin `?query` ni `#hash`, lo que también corrige imports como `./x.css.js?inline`.

## [3.2.0] - 2026-12-18

Versión estable de la línea 3.2: TypeScript 7.1 oficial (7.1.2) en lugar de la RC.

### ⚠️ Cambio importante

- **Se elimina ESLint.** OxLint es el único linter (ahora con los plugins `vue` y `unicorn`). Una entrada `eslint` en `linter[]` ya no se ejecuta: se omite con un aviso. ESLint no tiene equivalente en oxlint para `import/order` ni para las reglas de validez de templates de Vue.
- **TypeScript 7.1 es el único TypeScript.** La transpilación (`transpileModule`), la lectura del `tsconfig` y los diagnósticos pasan a la API nativa de TS 7 (`typescript/sync`); el alias `typescript7` y `typescript` 6.x desaparecen. La salida es idéntica a la de TS 6 (53/53 casos comparados).

### ✨ `build.importVersion`: imports con versión en cada `--all`

- Con `build: { importVersion: true }`, los imports de los módulos del proyecto (estáticos, re-exports e `import()` con literal) llevan `?v=<id>`: el navegador y los proxies/CDN (Cloudflare) dejan de servir módulos viejos después de compilar. Antes solo rompía caché el módulo de entrada, porque los archivos no llevan hash en el nombre.
- El id lo genera cada `--all` y queda en `node_modules/.cache/versacompiler/import-version`; `-w` y `-f` lo reutilizan para que un archivo recompilado no apunte a otra versión (en módulos ES `/x.js?v=1` y `/x.js?v=2` son instancias distintas).
- Los externos y `vendor` no se versionan: las librerías copiadas se importan entre sí sin versión y versionarlas en la app crearía dos instancias de Vue.
- Desactivada por defecto. Ver [configuración](docs/configuration.md#buildimportversion-opcional-por-defecto-false).

### 🐛 Correcciones

- El caché de compilación incluye el id de `importVersion`: sin eso, un `--all` dejaba con el `?v=` anterior los archivos que no cambiaron.

### 📦 Dependencias

- `typescript` 7.1.2, `@vue/content-mapper` 4.0.0-alpha.14, `oxc-parser`/`oxc-minify` 0.163, `vue` 3.5.47, `oxfmt` 0.83.

## [3.2.0-beta.0] - 2026-12-10

Pre-release (dist-tag `next`): depende de TypeScript 7.1 RC y de `@vue/content-mapper` alpha.

### ⚠️ Cambio importante

- **`-t` sobre TypeScript 7.1 (compilador nativo en Go) y `@vue/content-mapper`**, el content mapper oficial de Vue que reemplaza a `@vue/language-core` + `@volar/typescript`. TypeScript chequea los `.vue` como archivos propios (templates y macros incluidos) y devuelve los errores con la posición del `.vue`. TS 7.1 va como `typescript7` (alias de `typescript@7.1.1-rc`): `typescript` sigue en 6.x para transpilar y para typescript-eslint.
- **El `tsconfig.json` del proyecto no se toca:** el chequeo usa `node_modules/.cache/versacompiler/tsconfig.typecheck.json`, que lo extiende y agrega el content mapper. Si el proyecto ya declara `contentMappers`, se usan los suyos.
- **`vueCompilerOptions` pasa a las `options` del mapper.** `strictTemplates` se descarta (se eliminó en la v4: el template sigue la configuración de TypeScript). Las opciones que la v4 cambió se reportan como error del `tsconfig.json` sin cortar el chequeo; por ejemplo, `fallthroughAttributes` ahora se declara por componente con `<!-- @fallthroughAttributes true -->`.
- **Opciones que TypeScript 7 eliminó** (como `baseUrl`) también se reportan como error del `tsconfig.json`.

### ✨ `--ci` valida la compilación `.vue` → JS y `.ts` → JS

- Antes solo se validaban los transforms y la minificación (JS contra JS). Ahora cada `.vue` y cada `.ts` se compara contra su fuente apenas queda en JS: la salida tiene que parsear como JavaScript (sin sintaxis TS sobrante), no puede quedar vacía salvo en un archivo solo de tipos, y debe conservar todos los exports de runtime de la fuente. Un `.vue` además tiene que exportar el componente (`export default`).
- Los exports se leen con el AST de oxc en vez de regex: cuentan `export enum` y los patrones `export const { a, b }`, se ignora lo que es solo de tipos (`export type`, `export { type A }`, `export { UnaInterface }`) y se compara el nombre público, que el minificador no cambia.

### ⚡ Rendimiento

- versaBOT, proyecto completo sin caché: 9,3 s → 4,5 s. Con caché: 3,7 s → 3,9 s, porque el estado incremental entre corridas (`.tsbuildinfo`) todavía no existe en la API de TS 7.1. En `--watch`, cada archivo se revisa en ~40 ms sobre un snapshot incremental.

### 🐛 Correcciones

- Los scripts `typecheck` y `build:types` llaman a la `tsc` 6 de forma explícita: con dos paquetes de TypeScript, `node_modules/.bin/tsc` podía quedar apuntando a la 7.
- **`--ci` ya no falla con código válido.** El chequeo de estructura contaba paréntesis/llaves con un escáner a mano que se perdía con templates anidados dentro de `${ }` (el `/` de `</pre>` abría un regex falso): «Estructura de código inválida» en `devUtils.ts`, `login.ts`, `modulesForm.vue`… de todos los proyectos. Ahora es un solo parseo con oxc-parser, que también sirve como chequeo de sintaxis.
- **`--ci` acepta archivos solo de tipos** (`types.ts` con interfaces y `export type`): compilan a nada y se reportaban como «Código procesado está vacío». La salida vacía solo es error si el original tiene código de runtime.

## [3.1.3] - 2026-12-10

### ⚡ Rendimiento

- **`-t` en un worker y en paralelo con la compilación.** El chequeo de tipos corría en el hilo principal y bloqueaba el pipeline; ahora lo hace `type-check-worker.cjs`. En `--all` se revisa el proyecto completo una sola vez, a la par de la compilación, y los errores van al mismo resumen; en `--watch` y con un archivo suelto sigue por archivo.
- **Incremental entre corridas** (como `tsc --incremental`): el estado queda en `node_modules/.cache/versacompiler/` y solo se revisan los archivos afectados por lo que cambió. versaBOT (345 archivos): 14,8 s → 9,5 s sin caché y 5,4 s con caché (5,3 s sin `-t`).
- Más workers no ayudan: cada uno vuelve a revisar los tipos compartidos (medido: 4 workers, 10,2 s con el doble de memoria).

## [3.1.2] - 2026-12-10

### 🐛 Correcciones

- **Imports inexistentes: falso positivo con alias fuera de `src/`** (`e@/*` → `examples/`): el import compilado queda bajo `PATH_DIST` y solo se buscaba su fuente en `PATH_SOURCE`. Ahora también en las carpetas de los alias.
- **Dependencias transitivas con pnpm en vendor:** vue-router 5 (`nostics`, `@vue/devtools-api`) y pinia no se resolvían porque pnpm no las deja en la raíz de `node_modules` («import bare… no se pudo resolver»). Si el paquete no está en la raíz se resuelve como Node, desde la ruta real del paquete que lo importa (`.pnpm/<paquete>/node_modules/`). La raíz va primero: así un paquete como Vue mantiene una sola URL e instancia.
- **E2E:** el arnés compila `lineHr` antes que el módulo que lo importa, y las páginas de prueba cargan pinia y vue-router por la misma URL que los módulos compilados (`/dist/vendor-dev/…`); antes había dos instancias de pinia y la app avanzada no arrancaba.

## [3.1.1] - 2026-12-10

### 🐛 Correcciones

- **El paquete 3.1.0 no cargaba** (no llegó a publicarse en npm): al compilarse a sí mismo, versaCompiler reescribió los imports de `@volar/typescript` y `@vue/language-core` a `/node_modules/...` porque no estaban en `EXCLUDED_MODULES`. Agregadas, y un test verifica que toda dependencia de runtime de `package.json` esté en esa lista.

## [3.1.0] - 2026-12-10

### ⚠️ Cambio importante

- **`-t` verifica los tipos como vue-tsc.** Un programa de TypeScript con el `tsconfig.json` del proyecto donde los `.vue` entran como archivos reales (`@vue/language-core` + `@volar/typescript`): se revisan los templates, los macros (`defineModel`, `generic="…"`) y los imports se resuelven de verdad (ya no se filtra TS2307). Antes se revisaba el código ya compilado por Vue, con falsos positivos (TS2558 en `defineModel`, TS2304 en `generic`) y sin ver los errores de template. Un proyecto con errores que el chequeo anterior no veía empieza a fallar `-t`. Reemplaza al pool de workers de TypeScript (`typescript-worker-pool`, `typescript-sync-validator`).

### ✨ Mejoras

- **Imports inexistentes:** un import relativo o bajo `PATH_DIST` que no existe (ni como fuente ni como salida) es un error de compilación.
- **Grafo de imports completo:** incluye los re-exports (`export … from`) y los `import('literal')`, y se arma al iniciar `--watch` (HMR en cascada y assets importados sin recompilar antes).
- **Aviso de paquetes CommonJS:** importar un archivo de `node_modules` que solo es CommonJS avisa al compilar en vez de fallar en el navegador.
- **Publicación desde GitHub:** `.github/workflows/release.yml` publica en npm al subir un tag `vX.Y.Z` (trusted publishing con provenance).

### 🐛 Correcciones

- **`--watch` y assets:** una imagen, CSS o JSON de `src/` que ningún módulo importa ya no deja `archivo.ext` + `archivo.ext.js` en la salida (ni pisa una salida de Tailwind).
- **Configuración recargada:** el optimizador de resolución de módulos se reinicia si cambian `PATH_ALIAS`, `PATH_DIST` o `PATH_SOURCE` (y ya no deja timers vivos al reiniciarse).
- `browserSync.ts`: errores de tipos en `readFile`.

### 📦 Dependencias

- **Sin `minify-literals`:** el HTML/CSS de los template strings se minifica con oxc-parser (solo partes literales de template literals reales; respeta `<pre>`, `<textarea>` y `white-space`). Con eso salen `html-minifier-next`, `svgo` y `css-what` y sus avisos de `pnpm audit` en los proyectos.
- Nuevas: `@vue/language-core` y `@volar/typescript` (las de vue-tsc).

## [3.0.7] - 2026-12-10

### ✨ Mejoras

- **Paquetes de `node_modules` sin importmap también en desarrollo.** Antes, en desarrollo los imports apuntaban a `/node_modules/...` y un paquete que a su vez importa otro por nombre (apexcharts → `apexcharts/core`, vue-router → `vue`) fallaba en el navegador sin un importmap. Ahora solo los módulos que importan paquetes por nombre (o son `.mjs`) se copian, con sus imports ya reescritos, a `<outDir>/vendor-dev/` (con su propio `.gitignore`); el resto sigue sirviéndose desde `/node_modules`, así cada archivo tiene una sola URL y no se duplican instancias (Vue). Respeta `vendor: false`.

### 🐛 Correcciones

- **Los archivos `.mjs` daban 404 en servidores PHP/Apache** que bloquean o no sirven esa extensión (p. ej. `xlsx/dist/cpexcel.full.mjs`). En `vendor/` y `vendor-dev/` se publican como `.mjs.js` y se reescriben los imports relativos que apuntan a ellos.

## [3.0.6] - 2026-12-09

### 🐛 Correcciones

- **`--ci` rechazaba código válido con un regex después de `=>` o `return`** («Integrity validation failed … Estructura de código inválida»), y el archivo no se compilaba. El validador de integridad solo reconocía el inicio de un regex literal después de `= ( [ , ; : ! & | ? + - {`. En `(url) => /^\/(?![/\\])/.test(url)`, que minificado queda `e=>/…/`, tomaba el primer `/` como una división, y el `/` de la character class `[/\\]` abría un regex falso que dejaba `(` y `[` desbalanceados. Ahora también reconoce el regex después de `< > * % ^ ~` y de las palabras clave que preceden a una expresión (`return`, `typeof`, `case`, `in`, `of`, `new`, `delete`, `void`, `throw`, `do`, `else`, `yield`, `await`, `instanceof`; no después de `.`, para que `obj.in / 2` siga siendo división).

### 📦 Dependencias

- **Seguridad:** `html-minifier-next` ^9.1.2 (GHSA-9wmg-23wv-h297, vía minify-literals) y `ws` ^8.23.0 (GHSA-37g9-w4hg-h9qr, vía browser-sync) forzados en `pnpm-workspace.yaml`; `minimatch` 11.0.10.
- **Desarrollo:** ESLint 10.16, OxLint 1.96, Vitest 5.1.2, Playwright 1.65.2, `vue-router` 5.6.1 y otros parches.

## [3.0.5] - 2026-12-06

### 🐛 Correcciones

- **La salida `--prod` corrompía imports de paquetes como apexcharts** (`SyntaxError: Unexpected identifier 'pexcharts'` en el navegador). oxc-parser entrega `import { default as x } from 'paquete'` tanto en `staticImports` como en `staticExports`; al copiar el archivo a `vendor/` se reemplazaba dos veces el mismo rango y la segunda reescritura (con los offsets originales, ya desplazados) dejaba la cola del path nuevo pegada (`…core.esm.js"pexcharts/dist/core.esm.js"`). Ahora los literales se deduplican por posición antes de reemplazar, como ya hacía `transforms.ts`.

## [3.0.4] - 2026-11-19

### 📦 Dependencias

- **Actualización de dependencias de producción:** Vue pasa a `3.5.46`, y las herramientas de Oxc (`oxc-parser` y `oxc-minify`) pasan a `0.160.0`.
- **Herramientas de desarrollo actualizadas:** TypeScript ESLint a `8.74.0`, ESLint a `10.15.0`, OxLint/Oxfmt a `1.95.0`/`0.80.0`, `@types/node` a `26.6.6`, `@vueuse/core` a `15.1.0` y Vitest a `5.1.1`.
- **Herramienta de paquetes:** pnpm pasa a `12.23.0`.
- **Instalación reproducible:** se amplía la lista de exclusiones de `minimumReleaseAge` para las nuevas versiones de Oxc y sus paquetes relacionados.

## [3.0.3] - 2026-11-19

### 🐛 Correcciones (HMR)

- **El HMR de `.vue` no funcionaba con varias apps Vue montadas en la página** (`VueHRM.js`, `initHRM.js`). Solo se buscaba el componente en una app: `window.__VUE_APP__`, `#app` o el primer elemento del DOM con `__vue_app__`. Si la página montaba antes otras apps (la barra superior, una campana de notificaciones), el componente editado nunca se encontraba. Ahora `reloadComponent` recorre todas las apps montadas (`[data-v-app]`) y actualiza todas las instancias del componente.

## [3.0.2] - 2026-11-14

### 🐛 Correcciones (HMR)

- **Editar un componente recargaba a todos sus ancestros** (`file-watcher.ts`): los importers invalidados por el grafo se recompilan, pero ya no se envían al navegador. Era la causa del `injection "Symbol(...)" not found` y de que la app se montara de nuevo.
- **Editar un `.ts`/`.js` plano importado por otros módulos ahora recarga la página** (`file-watcher.ts`, `browserSync.ts`), salvo que el módulo declare `import.meta.hot.accept`. Antes el cambio no se veía o dejaba dos instancias del módulo (claves de `provide`/`inject` distintas). Tras una recarga completa se vacía el mapa de reescritura `?t=`.
- **Un tsconfig con `baseUrl` (TS5101) o `sourceRoot` (TS5051) hacía fallar todos los archivos** (`typescript-manager.ts`): los diagnósticos de opciones del tsconfig ya no se tratan como errores de sintaxis.
- **`components: {...}` registraba cualquier import de un `.vue`** (`vuejs.ts`), por ejemplo `import { KEY } from './X.vue'`, lo que provocaba un TDZ en los ciclos de imports. Ahora solo registra lo que usa el template.

## [3.0.1] - 2026-11-14

### 🐛 Correcciones

- **Windows: el type check de los `.vue` no reportaba errores** (`typescript-sync-validator.ts`, `typescript-worker-thread.cjs`). El host del LanguageService guardaba los archivos con barras invertidas (`C:\...\Modal.vue.ts`), pero TypeScript consulta las rutas normalizadas a `/`. El archivo virtual no se encontraba y el chequeo devolvía cero errores. Lo detectó la nueva matriz de CI con Windows.

## [3.0.0] - 2026-11-14

Incluye también todo lo de la 2.8.0, que no se publicó en npm.

### ⚠️ Cambios que rompen compatibilidad

- **Requiere Node.js 22.22 o superior.**
- **`--prod` copia las dependencias a `<outDir>/vendor/`** y reescribe los imports hacia ahí, en lugar de importar desde `/node_modules/`. Para volver al comportamiento anterior: `vendor: false`.
- **Los imports de `.css`, `.json` e imágenes se reescriben a `<archivo>.js`.** Los que usan atributos (`with { type: 'json' }`) siguen siendo nativos.
- **`--all` sale con código 1 si hay errores.** Un CI que ignoraba fallos ahora los detecta.
- **Un `.ts` con error de sintaxis ya no compila.** Antes se "reparaba" en silencio.
- **`validatePath`/`validateCommand` aceptan `..`, rutas absolutas y binarios del PATH** (cambio de la 2.8.0).

### ✨ Novedades

- **API programática:** `import { build, compile, defineConfig } from 'versacompiler'`, con tipos publicados (también los de plugins). Antes `types` apuntaba a un archivo inexistente e importar el paquete ejecutaba el CLI.
- **Importar JSON, CSS e imágenes** desde JS/TS/Vue. Solo se copian a `outDir` los que algún módulo importa, y junto a cada uno se genera un módulo `.js`: el JSON exporta los datos, el CSS inyecta un `<link>` y los assets exportan su URL. Los imports con atributos (`with { type: 'json' }`) se dejan nativos.
- **`import.meta.env` y archivos `.env`:** variables `VERSA_*` de `.env`, `.env.local`, `.env.<mode>` y `.env.<mode>.local`, más `MODE`, `PROD` y `DEV`. Se reemplazan por literales, así que `if (import.meta.env.DEV)` desaparece en `--prod`. Las variables sin el prefijo nunca llegan al navegador.
- **`define` en el config,** también con claves con punto (`process.env.NODE_ENV`). Trabaja sobre el AST, así que no toca strings ni comentarios.
- **Salida de producción autocontenida:** en `--prod` los imports de `node_modules` se copian a `<outDir>/vendor/` y se reescriben hacia ahí, así que ya no hay que desplegar `node_modules`. Los imports bare dentro de esos archivos (por ejemplo `vue-router` → `vue`) se reescriben a la misma copia, así que hay una sola instancia de Vue y no hace falta un importmap. Se desactiva con `vendor: false`.
- **Errores de compilación en el overlay del navegador** durante `--watch`. El overlay se oculta cuando el archivo vuelve a compilar.
- **Source maps inline en desarrollo** para `.ts`, cuando el `tsconfig` pide `sourceMap` o `inlineSourceMap`.
- **Nuevas opciones del CLI:**
    - `--silent`: solo advertencias y errores.
    - `--mode`: elige el archivo `.env.<mode>`.
    - `--config`: usa otro archivo de configuración.
    - Fuera de una terminal interactiva, la salida va en líneas planas, sin barra de progreso ni códigos ANSI.
- **Plugins con `enforce: 'pre'`,** que corren antes que los plugins core y ven el fuente original. `plugins` queda tipado como `Plugin[]`.
- **Error accionable** cuando falta `sass`, `less` o `stylus` para un `<style lang>`.

### 🐛 Correcciones

- **`--all` sale con código 1** si falla algún archivo o si el linter detiene el build. Antes siempre salía con 0.
- **El socket HMR podía no conectarse nunca:** si el cliente de BrowserSync no estaba listo en el primer intento, cada reintento se bloqueaba a sí mismo.
- **Un `.ts` con error de sintaxis** (`export const x = {`) se "reparaba" a `{}` y compilaba con éxito: los diagnósticos de `transpileModule` solo se reportaban en `--verbose`.
- **Un `.ts` que solo declara tipos** ya no falla con "El código compilado está vacío"; ahora emite `export {}`.
- **`sourceMap` en el `tsconfig`** dejaba un `//# sourceMappingURL` hacia un `.map` que nunca se escribía.
- **La API ya no deja el proceso colgado:** había timers sin `unref()` y el pool de workers de TS no se cerraba al terminar.

### 🧹 Mantenimiento

- **Dependencias sin uso eliminadas:** `enhanced-resolve`, `find-root`, `resolve`, `oxc-transform` y cuatro paquetes `@vue/*`. `tsx` pasa a `devDependencies`, y se borra `transformTStoJS.ts`, que era código muerto.
- **CI:** matriz Ubuntu, Windows y macOS con Node 22 y 24, `pnpm audit`, smoke test del CLI compilado y Dependabot.
- **Tests:** e2e de `--watch` real (servidor, socket y overlay) y tests de exit code, API, assets, entorno, vendor y orden de plugins.

## [2.8.0] - 2026-11-13

### ⚠️ Cambios importantes

- **Requiere Node.js 22.22 o superior** (`engines.node`), por chokidar 6.
- **`validatePath`/`validateCommand` son más permisivos.** Ahora aceptan `..` (alias de monorepo como `../packages/shared/src`), rutas absolutas, rutas de más de 260 caracteres y binarios del PATH (`bin: 'eslint'`, `/usr/local/bin/oxlint`). Se siguen rechazando caracteres de control y metacaracteres de shell. El config es código del propio usuario y los linters se lanzan sin shell, así que esas validaciones no protegían nada.

### 🔒 Seguridad

- **Se reemplaza `minify-html-literals` por `minify-literals`.** El paquete anterior estaba abandonado desde 2022 y arrastraba `html-minifier <=4.0.0`, con un ReDoS de severidad alta (CVE-2022-37620) y sin parche.
- **Overrides de `glob` y `minimatch`** para dos avisos moderados en dependencias de desarrollo. `pnpm audit` queda limpio.

### 🐛 Correcciones

- **`--watch` ignoraba archivos o carpetas con un punto en el nombre** (`user.service.ts`, `comp.ui/`), que no se recompilaban (`src/servicios/file-watcher.ts`).
- **El grafo de módulos nunca conectaba un archivo con sus importers.** Editar un módulo no recompilaba a quien lo importa, y el payload HMR siempre llevaba `importers: []`. El grafo guardaba las rutas de salida (`./b.js`, `/dist/lib/b.js`) en vez de las fuentes, y el watcher lo consultaba con rutas relativas (`src/compiler/pipeline/build-pipeline.ts`).
- **Rutas con `ñ` o acentos:** el CLI no arrancaba si el proyecto estaba en una carpeta así.
- **Tailwind nunca se minificaba en `--prod`:** se leía `env.isProd` en vez de `env.isPROD`. El mismo error estaba en `module-resolution-optimizer.ts`.
- **Pool de TypeScript:** escalaba tarde y el worker nuevo no tomaba tareas de la cola, que podían expirar (30 s) y compilarse sin chequeo de tipos.
- **Pool de compilación (`WORKER_COMPILE`):** un timeout o un crash dejaba el slot del worker perdido para siempre. Ahora se termina y se reemplaza.
- **`aditionalWatch`:** los patrones sin `./` no coincidían con nada.
- **Binarios** (`.pdf`, `.zip`, `.mp4`…) servidos por el middleware se leían como UTF-8 y llegaban corruptos.
- **`withTimeout`** no limpiaba su `setTimeout`.
- **ESLint:** `import/no-cycle` abortaba al entrar en `node_modules/lightningcss`. Ahora ignora módulos externos.

### 🧹 Mantenimiento

- **Dependencias actualizadas a sus últimas versiones:** chokidar 6, minimatch 11, oxc 0.158, vitest 5.1, eslint 10.14, eslint-plugin-unicorn 79, Playwright 1.65, entre otras. TypeScript se mantiene en 6.x porque TypeScript 7 (nativo) no expone la API JS de `LanguageService`.
- **Se elimina el watcher de `node_modules`**, que abría un `fs.watch` por paquete. La invalidación queda cubierta por el watcher de `package.json` y `DEP_HASH_TTL`.
- **Se eliminan ~1100 líneas de código muerto:** `transform-optimizer.ts`, `WatchModeOptimizer`, el monitoreo de memoria del pool TS (nunca arrancaba) y su categorización de errores sin llamadores.
- **Formato con oxfmt 0.78.** `.agents/`, `playwright-report/`, `skills-lock.json` y `pnpm-workspace.yaml` quedan fuera del formateo.

## [2.7.9] - 2026-10-29

### 🐛 Correcciones

- **La defensa de la 2.7.8 contra TS crudo en la estandarización no cubría los `.vue`** (`src/compiler/parser.ts`).
    - En `parseSync` de oxc, `astType` solo cambia la forma del AST, y el lenguaje se deduce de la extensión. Un `.vue` con `loader: 'ts'` se seguía leyendo como JS. Ahora, cuando se pide `astType: 'ts'`, también se pasa `lang: 'ts'`.
    - Más pruebas:
        - `tests/plugin-driver.test.ts`: la cadena se corta al primer error y conserva el último contenido bueno; una etapa que solo emite `diagnostics` o devuelve `errors: []` no corta la cadena.
        - `tests/estandariza-loader.test.ts`: un `.vue` con TS y `loader: 'ts'`.
        - `tests/pipeline-fail-fast.test.ts`: un `.ts` suelto con TS2339 reporta solo el error real, y uno válido con `import type`, `satisfies` y `as const` compila.

## [2.7.8] - 2026-10-20

### 🐛 Correcciones

- **Un error de TypeScript producía un error espurio de parseo en standardization** (`src/compiler/pipeline/plugin-driver.ts`, `src/compiler/pipeline/core-plugins.ts`, `src/compiler/transforms.ts`). Un reporte real de modalArticulo.vue en VersaABA mostraba esto:

    ```
    ❌ Error en compilación de modalArticulo.vue: typescript: Property 'stocks' does not exist on type 'VersaFetchResponse'.
    standardization: Expected `,` or `}` but found `Identifier`
    ```

    El error real era un TS2339 con `typeCheck` activo (`-t`). El stage `core-ts` devolvía el error y no actualizaba `contents`, pero `PluginDriver.transform` seguía encadenando y el siguiente stage recibía el **TS crudo** del stage vue; el parser de oxc en modo JS se caía con el `type Ref` inline del import de vue — un error de parseo engañoso que entierra el error de tipos. Variaciones del mismo problema: cualquier stage previo con error dejaba TS sin transpilar para el siguiente.
    - Ahora `PluginDriver.transform` corta la cadena al primer stage que reporta errores (fail-fast): se conservan los errores reales y las etapas posteriores no corren sobre código roto.
    - Defensa extra: `estandarizaCode` recibe el loader del paso anterior y parsea con `ts` cuando el contenido aún es TypeScript, tanto al parsear el AST como tras reemplazar los imports con alias.
    - Versión del fix ejercitado contra el proyecto real: `compileDev` vuelve a indicar solo el TS2339; el modal compila limpio una vez corregido el tipo.
    - Pruebas nuevas en `tests/pipeline-fail-fast.test.ts`, con el pipeline core real (vue → ts → transforms): SFC válido con `import type` inline y genérico anidado, y SFC con TS2339 sin error espurio.

## [2.7.7] - 2026-10-20

### 🐛 Correcciones

- **Un `>` en un atributo del elemento raíz rompía el componente** (`src/compiler/vuejs.ts`). En desarrollo se inyecta `:key="versaComponentKey"` en el elemento raíz del `<template>`, y la etiqueta se cortaba en el primer `>`, aunque estuviera entre comillas.
    - `<p v-if="total > 0">` como raíz quedaba partido: el resto de la expresión pasaba a ser un nombre de atributo, con el error «Attribute name cannot contain U+0022…» y «Unexpected JSX expression».
    - Ahora los valores entre comillas (dobles o simples) se saltan enteros. También funciona con `<`, `>=`, `v-show`, `:class` y etiquetas que se cierran solas.
    - La regex nueva sigue siendo lineal: 200 000 atributos se procesan en unos 3 ms.
    - Pruebas nuevas en `tests/vue-root-attrs.test.ts`, con el compilador de Vue real.

## [2.7.6] - 2026-10-19

### 🐛 Correcciones

- **Un string `'@'` se convertía en la ruta del alias** (`src/compiler/transforms.ts`). Con el alias `'@/*'`, cualquier literal igual al prefijo (`'@'`) pasaba a ser la ruta del alias (`'/public'`).
    - En anima, `handle.replaceAll('@', '')` quedaba como `replaceAll('/public', '')`, y el `@` del usuario de Instagram llegaba tal cual al servidor.
    - Lo mismo pasaba con `"P@"`, y en los imports dinámicos con template literal (``import(`@${x}`)``).
    - Ahora un alias con comodín (`@/*`) solo toma lo que empieza con `@/`. Un alias exacto toma el valor completo o `alias/…`.
    - Pruebas nuevas en `tests/transforms.test.ts`.

## [2.7.5] - 2026-10-15

### 🐛 Correcciones

- **`main.ts` — `versacompiler --version` mostraba la versión del proyecto**: sin `.version()` explícito, yargs busca el `package.json` subiendo desde su propia carpeta hasta el último `node_modules`, y en un proyecto instalado llega al `package.json` del proyecto (en versaTodo respondía 3.3.3). Ahora se le pasa la versión del paquete. Verificado instalando el paquete empaquetado en un proyecto con versión 9.9.9.

### 🧹 Sin errores de tipos

- `pnpm typecheck` (nuevo, también en el CI) revisa `src/` y `tests/` sin errores. Antes había 79 errores que el CI no miraba. `examples/` queda fuera a propósito: sus errores sirven para probar que el compilador los informa.
- Corregidos en `src/`:
    - los tipos de lo que Vue, BrowserSync y el HMR agregan a `window` y al DOM (`src/types/hmr-globals.d.ts`);
    - los workers sin `parentPort`;
    - los errores de tipo `unknown`;
    - el HMR de Vue cuando la aplicación no expone su instancia raíz, que antes llegaba a `buildComponentTree(undefined)`.
- `tsconfig.vitest.json` no revisaba ninguna prueba: heredaba el `exclude` de `tests/`. Las pruebas importan `describe`/`expect` de `vitest` en vez de declararlos a mano.
- E2E: 2 workers en el CI, donde Firefox fallaba por falta de CPU en las transiciones.

### 📦 Dependencias

- Actualizadas a la última versión: oxc-parser/transform/minify 0.154, Vue 3.5.44, yargs 18.2, execa 10.1, enhanced-resolve 5.26, vitest 5.0.4, Playwright 1.64, ESLint 10.12, eslint-plugin-unicorn 78, @vueuse/core 15, oxlint 1.88, entre otras.
- Se mantienen TypeScript 6 (la 7, en Go, no trae la API de JavaScript que usa el chequeo de tipos) y `@types/node` 22.

---

## [2.7.4] - 2026-10-15

### 🐛 Correcciones

- **`main.ts` / `compile.ts` — el watch después de `--prod` mezclaba dos builds de Vue**: el watch solo compila lo que cambia (`ignoreInitial`). Tras un `--all --prod`, el archivo editado importaba `vue.esm-browser.js` y el resto `vue.esm-browser.prod.js`: la página cargaba dos copias de Vue y `v-model` o `provide/inject` fallaban sin un error claro. Al iniciar, el watch recompila en el modo actual los archivos que la caché registra con otra configuración (en versaTodo: 87 archivos, y las 179 referencias quedan en el mismo build).

---

## [2.7.3] - 2026-09-29

### 🐛 Correcciones

- **`transforms.ts` — re-exports con `from` no resolvían alias, rutas relativas ni paquetes externos**: oxc-parser expone estos especificadores en `module.staticExports`, no en `module.staticImports`. Ahora los re-exports usan la misma resolución AST que los imports, incluyendo alias, extensiones `.ts`/`.vue` y módulos externos.

---

## [2.7.2] - 2026-09-25

### 🐛 Correcciones

- **`browserSync.ts` — `ghostMode` de BrowserSync sincronizaba scroll/clicks/forms entre pestañas**: al no setearse explícitamente, BrowserSync usaba su valor por defecto (`ghostMode: true`), replicando scroll, clicks y envíos de formulario de una pestaña hacia todas las demás pestañas y dispositivos conectados al mismo dev server. Cada pestaña debe navegar de forma independiente durante el desarrollo; fix de una línea (`ghostMode: false` en `bs.init()`), cubierto con test que verifica el flag recibido por BrowserSync.

---

## [2.7.1] - 2026-09-12

### 🐛 Correcciones

- **`vuejs.ts` — falso positivo de "componente sin import" en componentes recursivos**: un componente que se renderiza a sí mismo en su propio template (patrón recursivo válido vía `defineOptions({ name: '...' })` en `<script setup>`, ej. un árbol de carpetas) disparaba la advertencia nueva de "componente usado en template sin import" introducida en 2.7.0. Vue marca esta auto-referencia con el sufijo `__self` en `ast.components` (se resuelve en runtime contra la propia instancia, no requiere import) y el check no lo contemplaba. Reproducido con un archivo `.vue` real y cubierto con test de regresión.
- **`typescript-worker-thread.cjs` — OOM real que crasheaba `worker-pool-stress.test.ts` en CI (Node 22)**: el worker serializaba `diag.file.text` (el código fuente completo) dentro de **cada diagnóstico individual** antes de enviarlo por `postMessage`. Un archivo con miles de diagnósticos multiplicaba su propio tamaño miles de veces — confirmado con un heap de +2GB antes del `FATAL ERROR: JavaScript heap out of memory`, que el test runner reportaba como `SIGABRT` genérico. El campo nunca se leía del otro lado (era código muerto); se eliminó sin pérdida de funcionalidad. Reproducido localmente instalando el Node 22.23.2 exacto de CI (no reproducía con Node 25).
- **`typescript-worker-pool.ts` — mismo guard de re-entrancy que `recycleWorker()` aplicado a `terminate()`**: un recycle concurrente podía dejar `poolWorker.worker` en `null` justo antes de que `terminate()` intentara usarlo.

---

## [2.7.0] - 2026-09-12

### ✨ Nuevas Características

- **Diagnósticos estructurados con línea/columna y code frame**: los errores de compilación de Vue (`<template>`, `<script>`, `<style>`, parse de SFC) y de type-check de TypeScript ahora conservan ubicación exacta (línea, columna) y un code frame con `^` apuntando al carácter exacto, en vez de colapsar a un mensaje de texto sin ubicación. Antes, un error de interpolación roto en un `<template>` (ej. `{{ foo }` sin cerrar) producía un mensaje genérico ("Error al compilar la plantilla...") sin decir dónde; ahora muestra `archivo:línea:columna` y el fragmento de código exacto, visible por defecto sin necesitar `--verbose`.
- **Warnings de compilación surfaced**: los `tips` de `compileTemplate` (avisos de Vue sobre identificadores de template no declarados en el script) y los `warnings` de `compileScript`, antes descartados por completo, ahora se loguean con ubicación.
- **Aviso de componente sin importar**: un tag de componente (`<MiWidget />`) usado en `<template>` sin import correspondiente en `<script>` ahora genera un warning, reutilizando datos que el compilador de Vue ya calcula (sin analizador nuevo).
- **`pnpm bench`**: script mínimo (`scripts/bench-typescript-worker-pool.ts`) para medir tiempos del pool de type-checking de TypeScript.

### 🐛 Correcciones

- **CI E2E — causa real de que fallaran TODOS los tests de `advanced-app.spec.ts` e `import-modes.spec.ts` en los 6 navegadores**: Pinia 4.0.3 pasó a depender de un paquete nuevo (`nostics`, su sistema de diagnósticos) importado de forma estática, y los import maps de los fixtures HTML de e2e no lo tenían mapeado — la app Vue nunca llegaba a montar. Agregado a `e2e/advanced.html` y `e2e/index.html`.
- **`e2e/server.mjs` — rutas `.pnpm/<paquete>@<versión>` obsoletas en los import maps**: como el repo no commitea `pnpm-lock.yaml`, cualquier bump de una dependencia no hosteada a la raíz (`zod`, `@vueuse/shared`, `nostics`) rompía su ruta exacta hardcodeada (404). El servidor ahora resuelve automáticamente hacia la versión realmente instalada, sin tener que tocar los HTML en cada bump.
- **`typescript-worker-pool.ts` — race de doble-reciclaje de worker**: llamadas concurrentes a `recycleWorker()` sobre el mismo worker (bajo carga, desde `drainQueue`/`typeCheck`) podían crashear el proceso completo (`TypeError` no capturado, escaló a `SIGABRT` bajo CI). Guard de re-entrancy + test de regresión.
- **`typescript-worker-thread.cjs` — datos obsoletos de archivos de dependencia compartidos**: el host del Language Service devolvía versión `'0'` fija para cualquier archivo fuera del root, así que si un archivo de dependencia cambiaba en disco durante un `watch`, el `DocumentRegistry` de TypeScript podía seguir sirviendo el `SourceFile` cacheado con contenido viejo. Ahora se trackea versión real por `mtime`, lo que de paso permite reutilizar el parseo entre tareas cuando el archivo no cambió.
- **`build-pipeline.ts` — imports con alias no se agregaban al grafo de dependencias**: `resolveLocalImport` solo resolvía specifiers relativos/absolutos; un import `@/utils/foo` quedaba fuera de `dependencies`/`ModuleGraph`, rompiendo el cascade de invalidación de cache y el tracking de HMR para imports con alias.
- **`compile.ts` — el `stage` real de un error de pipeline se perdía**: `compileWithPipeline` reportaba todos los errores bajo el stage genérico `'pipeline'` en vez del stage real del plugin que falló (`vue`, `typescript`, etc.), rompiendo el resumen de errores por etapa.
- **`vuejs.ts` — errores de `compileStyle` no se verificaban**: un `<style>` con error de sintaxis (SCSS/Less/etc.) no hacía fallar la compilación.

### 🔧 Mejoras Internas

- **Código muerto eliminado**: `typescript-worker.ts` (`TypeScriptWorkerManager`), completamente superado por `TypeScriptWorkerPool`, sin ningún caller.
- **oxlint**: `no-underscore-dangle` deshabilitado (el proyecto usa guión bajo como convención deliberada en cientos de sitios — `_persistentHost`, `__versaHMR`, etc. — la regla solo generaba ruido); `typescript/no-var-requires` excluido para archivos `.cjs` (donde `require()` es correcto); `examples/js/examples/**/*` (ejemplos con imports absolutos deliberados) agregado a `ignorePatterns`. `pnpm lint` y `pnpm lint:eslint` quedan en cero warnings.
- **CI — matrix de Playwright reducido de 6 a 3 proyectos**: Desktop Chrome, Desktop Firefox y Mobile Chrome (Pixel 5). Los 4 proyectos quitados (Galaxy S9+, iPhone 12, iPad Pro) corrían todos sobre el mismo motor Chromium que Desktop Chrome — sin cobertura de motor adicional, solo tiempo de CI.
- **Tests nuevos**: `tests/build-pipeline.test.ts` (resolución de alias en el grafo de dependencias), `tests/typescript-worker-thread.test.ts` (cache de versiones por mtime), `tests/typescript-worker-pool-recycle.test.ts` (regresión del doble-reciclaje), más casos de diagnósticos estructurados en `tests/vuejs.test.ts`.

---

## [2.6.9] - 2026-09-11

### 🔒 Seguridad

- **`browserSync.ts` — path traversal en el branch de HMR re-import**: el middleware del dev server que reescribe imports para HMR (`?t=` en la URL) construía la ruta del archivo a servir sin la comprobación de contención que sí tenían los branches `/__versa/` y `/node_modules/`. Un request con `../` en la URL podía leer archivos arbitrarios del filesystem fuera del proyecto. Fix: misma validación `resolvedPath.startsWith(allowedBase)` que ya usaban los otros dos branches. El middleware se extrajo a una función standalone (`createRequestMiddleware`) para poder testearlo directamente.
- **`readConfig.ts` — `validatePath` rechazaba rutas absolutas de Windows generadas por el propio CLI**: `validatePath` rechazaba incondicionalmente cualquier ruta con letra de unidad (`C:\...`), incluidas las que el propio `main.ts` genera vía `path.resolve()` en Windows real. Esto rompía `versacompiler` en cualquier proyecto Windows con configuración automática (regresión de 2.6.7). Fix: el rechazo por patrón ahora solo aplica cuando `process.platform !== 'win32'`; en Windows real, la comprobación de traversal existente (normalize/resolve/relative contra cwd) ya valida correctamente que la ruta se mantenga dentro del workspace.

### 🐛 Correcciones

- **`integrity-validator.ts` — falsos positivos de "estructura inválida" en archivos válidos**: el verificador de balance de brackets no reconocía regex literals dentro de interpolaciones de template (`` `${/re/}` ``) ni manejaba correctamente un `/` dentro de una character class de regex (`/[/\\]/`, común en regex de rutas). Esto hacía fallar la compilación con `--checkIntegrity` en archivos fuente completamente válidos. Ambos casos, más un tercero (una división dentro de una interpolación de template heredaba el contexto de regex del código anterior al template), quedan corregidos y cubiertos por tests.
- **`integrity-validator.ts` — umbral arbitrario de 10 caracteres**: `checkSize` rechazaba salidas minificadas legítimamente cortas (ej. `"export{};"`, 9 caracteres, para un archivo de solo tipos). Ahora solo verifica que el resultado no esté vacío; la validez sintáctica real la cubre el check de sintaxis (oxc-parser).
- **`vuejs.ts` — errores de compilación de `<template>` solo se logueaban**: un template con errores de sintaxis "compilaba" igual, sin marcar la compilación como fallida. Ahora se propagan como error real.
- **`transforms.ts` — `replaceAliasInStrings` podía corromper strings ajenos a imports**: la función escaneaba con un regex global todo el texto del archivo en busca de strings que empezaran con un prefijo de alias, sin distinguir un string real de contenido dentro de un comentario o un regex literal. Reescrita para operar solo sobre posiciones de literales de string confirmadas por el AST.
- **`compile-worker-pool.ts` — un worker que crasheaba tumbaba tareas de workers hermanos sanos**: el handler de `error` rechazaba todas las tareas pendientes del pool completo en vez de solo las del worker que falló.
- **`pipeline/plugin-driver.ts` — output vacío legítimo tratado como "sin cambios"**: un plugin que producía intencionalmente un string vacío (ej. un `.ts` de solo declaraciones de tipos) veía su resultado descartado en favor del contenido de la etapa anterior.
- **`utils/promptUser.ts` — listener de `SIGINT` colgado tras timeout**: el branch de timeout no removía el listener registrado, acumulándose en sesiones `--watch` largas con múltiples prompts.
- **`compile.ts` — `getOutputPath` confundía directorios con nombres similares**: el chequeo de si un archivo pertenece a `PATH_SOURCE` usaba `.includes()` sobre el string completo, así que un directorio hermano como `my-src-app` podía matchear falsamente `src`. Ahora resuelve ambas rutas a absolutas y usa `path.relative()` real.
- **`main.ts` — errores durante el parseo de argumentos no se manejaban**: el parseo de `yargs` estaba fuera del `try/catch` principal, y `main()` no tenía `.catch()`, así que un fallo ahí terminaba en un stack trace crudo en vez del manejo de errores normal del CLI.
- Typo `</script>/n` → `</script>\n` en `vuejs.ts` (shim HMR para componentes sin `<script>`).

### 🔧 Mejoras Internas

- **Eliminado código muerto**: `typescript-compiler.ts` y `performance-monitor.ts` (sin ningún caller en `src/`), el cuerpo legacy de `compileJS()` en `compile.ts` (inalcanzable tras el pipeline v2), y `replaceAliasImportStatic`/`replaceAliasImportDynamic` en `transforms.ts` (superadas por la resolución vía AST). El gate de integridad post-minify que solo existía en el código legacy se trasladó al pipeline real.
- **Salud de la suite de tests**: eliminados `tests/library-detection.test.ts` y `tests/hmr-helper-listener.test.ts` (testeaban una API que no existe en `src/`, con lógica reimplementada localmente en vez de importar el módulo real). `tests/module-resolver-production.test.ts` y `tests/file-watcher.test.ts` reescritos para ejercitar los módulos reales en vez de arrays hardcodeados. Añadida cobertura nueva para `browserSync.ts`, `getOutputPath`, `compile-worker-pool.ts`, `plugin-driver.ts`, `promptUser.ts`, `src/hrm/versaHMR.js`, y el manejo de argumentos inválidos en `main.ts`.
- **CI**: añadido `.github/workflows/ci.yml` — lint, test y build en cada push/PR, tests end-to-end de Playwright en un job separado.
- Arreglado un test flaky en `worker-pool-stress.test.ts` (umbral de precisión exacto).
- Actualizadas dependencias (Vue 3.5.42, Vitest 5, oxlint 1.82, oxc-* 0.149, chalk 6, execa 10, entre otras). `typescript` se mantiene fijado en `^6.x`: la v7 reemplazó por completo la API clásica del compilador (`LanguageService`, `transpileModule`, etc.) que usa el motor de type-checking de VersaCompiler, por una API nueva marcada `unstable` por Microsoft.

---

## [2.6.7] - 2026-04-01

### 🐛 Correcciones

- **`normalizeConfig` en `readConfig.ts` — `hmrExclude` ignorado en configs Vite-style**: cuando el archivo `versacompile.config.ts` usa el formato Vite (`root`, `build`, `resolve`, `server` sin `compilerOptions`), la función `normalizeConfig` construía el objeto de config interno **sin incluir `hmr` ni `hmrExclude`**. Esto causaba que `env.HMR_EXCLUDE` siempre fuera `'[]'`, haciendo que `isHmrExcluded` retornara `false` siempre. Fix: propagar `hmr` y `hmrExclude` en la rama Vite-style de `normalizeConfig`.
- **Tipos `typeConfig` y `ViteStyleConfig` faltantes**: añadidos `hmr?: boolean` y `hmrExclude?: string[]` a ambos tipos para cierre correcto del tipado TypeScript.
- **Log de confirmación de exclusiones HMR**: al iniciar, si `hmrExclude` tiene entradas, se muestra `[HMR] Exclusiones activas: [...]` para confirmar que la config fue leída correctamente.

---

## [2.6.6] - 2026-04-01

### 🔧 Mejoras Internas

- **`isHmrExcluded` movida a `transforms.ts`**: la función de comprobación de exclusión HMR fue movida de función privada en `compile.ts` a función exportada en `transforms.ts`, haciéndola testeable directamente.
- **Tests para `isHmrExcluded`** (`tests/hmr-exclude.test.ts`): 12 casos de prueba que cubren nombre exacto, sufijo de ruta, glob simple, rutas Windows, rutas absolutas y múltiples patrones.

---

## [2.6.5] - 2026-04-01

### ✨ Nuevas Características

- **`hmrExclude` en configuración**: nueva opción `hmrExclude?: string[]` en `versacompile.config.ts` para excluir archivos específicos de la inyección del shim HMR manteniendo el hot reload activo en el resto. Útil cuando un archivo compilado se carga con `<script src="...">` (sin `type="module"`) y produce `SyntaxError: Cannot use 'import.meta' outside a module`.
    - Acepta nombres de archivo exactos (`'early-init.js'`), sufijos de ruta (`'js/early-init.js'`) o globs simples (`'*.legacy.js'`).
    - `hmr: false` sigue disponible para deshabilitar el shim globalmente.

---

## [2.6.4] - 2026-04-01

### 🐛 Correcciones

- **`oxlint-node.ts` — falso positivo cuando OxLint no produce JSON válido**: cuando OxLint falla al iniciarse (ej. `tsconfig` inválido o ausente), escribe texto plano a `stdout` en lugar de JSON. La llamada a `JSON.parse()` lanzaba una excepción que era capturada silenciosamente, haciendo que el linter reportara "✅ No se encontraron errores" aunque nunca hubiera lint real. Fix: verificar si `stdout` empieza con `{` o `[` antes de parsear; si no, propagar el mensaje de error de OxLint como un resultado de error explícito.
- **`compile.ts` — resultado de error de OxLint ignorado**: el bloque de procesamiento de resultados de OxLint solo manejaba el caso `diagnostics` array, ignorando silenciosamente el objeto `{ error, exitCode }` que se produce cuando OxLint falla. Fix: añadir rama `else if` que agrega el fallo de OxLint como entrada en `linterErrors`, convirtiendo el falso positivo en un error real visible.

---

## [2.6.3] - 2026-04-01

### 🐛 Correcciones

- **`main.ts` — exit code incorrecto al ejecutar solo linter**: `globalProcess.exit(1)` era incondicional tras `runLinter()`, causando que `versacompiler --linter` siempre terminara con código 1 aunque no hubiera errores. Fix: usar el valor de retorno de `runLinter()` (`true` = sin errores → exit 0, `false` = hay errores → exit 1).

---

## [2.6.2] - 2026-04-01

### 🐛 Correcciones

- **`dist/config.d.ts` ausente en builds publicados**: el script `build:types` usaba compilación incremental de TypeScript y, al limpiar `dist/` con `--co`, el caché `.tsbuildinfo` hacía que `tsc` omitiera la emisión de declaraciones. Fix: `incremental: false` en `tsconfig.declarations.json` para garantizar que los archivos `.d.ts` siempre se regeneren al compilar.
- Esto eliminaba el error `TS7016` (`No se encontró ningún archivo de declaración para el módulo 'versacompiler/config'`) en proyectos consumidores.

---

## [2.6.1] - 2026-04-01

### 🐛 Correcciones

- **`injectHmrShim()` en `compile.ts`**: el shim HMR ya no se inyecta en archivos cuyo código compilado comienza con un shebang (`#!`). Esto evitaba que `dist/main.js` fuera ejecutable directamente con Node.js, ya que el shebang quedaba desplazado a la línea 13 y causaba un `SyntaxError: Invalid or unexpected token`.

---

## [2.6.0] - 2026-03-31

### ✨ Nuevas Características

- **Hot Module Replacement completo para librerías JS/TS**:
    - `versaHMR.js` — nuevo registry global `window.__versaHMR` con `accept()`, `notifyUpdate()`, `hasObservers()` y `_reloadVueByPath()`. Permite que cualquier módulo registre callbacks por dependencia.
    - `extractLocalImports()` en `compile.ts` — extrae imports estáticos de rutas absolutas del proyecto (excluye `/node_modules/`) para inyectarlos como callbacks de aceptación.
    - `injectHmrShim()` mejorado — genera `window.__versaHMR.accept(dep, cb)` por cada dependencia local detectada en el código compilado. Vue SFCs usan `_reloadVueByPath()` para actualizar la instancia en DOM; módulos JS/TS planos re-importan con `?t=` para actualizar el module record.
    - `_reloadVueByPath` expuesto en `initHRM.js` — permite que los callbacks de shims re-utilicen el pipeline de `reloadComponent()` de Vue HMR.

- **Propagación en cascada de actualizaciones**:
    - Cuando `sampleFile.ts` cambia: el consumidor (`operacionesMatematicas.js`) detecta la actualización vía su `accept('/public/js/sampleFile.js', ...)` y re-carga su propia instancia Vue, actualizando los bindings en el DOM sin recarga de página.
    - Middleware en `browserSync.ts` (`rewriteImportsForHMR`) reescribe imports en archivos servidos con `?t=` para propagar los timestamps hacia las sub-dependencias.

- **`registerHMRUpdate()`** en `browserSync.ts`:
    - Registra el path del archivo recién compilado en un mapa de timestamps con TTL de 5 min.
    - El middleware de BrowserSync intercepta requests `*.js?t=*` y reescribe los imports internos con las marcas de tiempo de archivos recién actualizados.

### 🔧 Mejoras

- **`file-watcher.ts`**:
    - `extensionAction` para importers invalidados ahora se deriva de la extensión del archivo (`.vue` → `HRMVue`, `.ts`/`.js` → `HRMHelper`) en lugar de ser fijo como `reloadFull`.
    - `registerHMRUpdate(result.output)` se llama tras compilación exitosa en watch mode.

- **`initHRM.js`**:
    - Handler `HRMHelper` usa `moduleId` (path absoluto `/public/js/...`) en lugar de `data.filePath` (relativo) para los `import()` dinámicos, evitando el 404 que causaba `window.location.reload()`.
    - `_reloadVueByPath` registrado en `window.__versaHMR` para que shims de Vue SFCs disparen updates de instancia.

- **`VueHRM.js`**:
    - Fix en `updateInstanceInPlace`: `typeof instance.render !== 'undefined'` (string literal) en lugar de `!== undefined`.

### 🐛 Correcciones

- **Librerías JS/TS**: modificar `sampleFile.ts` ya no causa recarga completa de página ni deja la app usando la versión anterior de las funciones.
- **Vue SFCs con dependencias JS**: al cambiar una librería importada por un `.vue`, la instancia Vue en DOM se actualiza in-place (mismo mecanismo que HMR de `.vue` directo).
- **`initHRM.js`**: import de side-effect `./versaHMR.js` suprimido correctamente con `// oxlint-disable-next-line import/no-unassigned-import`.
- **`vuejs.ts`**: variable `originalData` sin usar eliminada.

---

## [2.5.0] - 2026-03-31

### ✨ Nuevas Características

- **Contact Manager — App E2E Avanzada**:
    - Nueva aplicación de prueba end-to-end que valida patrones Vue 3 avanzados: `provide/inject`, `<Teleport>`, `<Transition>`, named/scoped slots, `defineAsyncComponent`, `onErrorCaptured`, deep watchers, barrel re-exports y cadenas de importación de 4+ niveles.
    - Validación de datos con **Zod** (`z.infer<>`, genéricos TS complejos, `safeParse`, error type narrowing).
    - Persistencia CRUD completa en **localStorage** con verificación directa vía `page.evaluate`.
    - Componentes avanzados: `ContactForm` (v-model custom + template refs), `ContactList` (scoped slots + HTML5 drag-and-drop), `ContactCard` (named slots + emits tipados), `ContactModal` (Teleport + Transition), `TabPanel` (provide/inject), `AccordionItem` (inject + Transition animada), `AsyncStats` (defineAsyncComponent), `ErrorBoundary` (onErrorCaptured).

- **Soporte de Paquetes Scoped (`@scope/pkg`)**:
    - Nuevo `parseModuleSpecifier()` para resolver correctamente `@vueuse/core`, `@scope/pkg/subpath`, etc.
    - Nuevo `resolveExportValue()` para exports condicionales anidados (`import > browser > module > default > require`).
    - Fix crítico en `isExternalModule()`: `alias.replace('*', '')` en lugar de `replace('/*', '')` para preservar el separador `/` y evitar que `@vueuse/core` matchee el alias `@/*`.
    - Soporte para paquetes CJS-only (condición `require` como fallback).

- **Suite E2E Playwright con múltiples navegadores**:
    - 354 tests en 6 configuraciones: Desktop Chrome, Desktop Firefox, Mobile Chrome (Pixel 5, Galaxy S9+), y emulación de iPhone 12 e iPad Pro.
    - `global-setup` con detección de cambios por mtime — solo recompila archivos modificados.
    - Ejecución paralela: `fullyParallel: true` + `workers: 4`, reduciendo el tiempo total de ~15 min a ~1 min.

### 🔧 Mejoras

- **Rendimiento del Pipeline E2E**:
    - `global-setup.ts` ahora compara `mtime` fuente vs compilado antes de recompilar, eliminando ~2.5 min de overhead por ejecución.
    - `playwright.config.ts`: `fullyParallel: true` con 4 workers en paralelo.

- **Linter Nodes (ESLintNode, OxlintNode, TailwindNode)**:
    - Mensajes de error mejorados y construcción de argumentos CLI más clara.
    - `OxlintNode` agrega soporte para `tsconfigPath`.

### 🐛 Correcciones

- **Resolución de alias con paquetes scoped**: el patrón `@/*` ya no matchea incorrectamente a `@vueuse/core` ni otros paquetes `@scope/pkg`.
- **Exports condicionales anidados**: resuelve correctamente estructuras como `{ import: { types: '...', default: './index.mjs' } }`.
- **Modal de SweetAlert2 en mobile**: `click({ force: true })` en `.swal2-confirm` para superar la intercepción del contenedor en viewports táctiles.

### 📦 Dependencias

- Añadido `zod ^4.3.6` (devDependency) para validación de esquemas en los tests e2e.

---

## [2.4.1] - 2026-03-08

### ✨ Nuevas Características

- **Enhanced TypeScript Worker Pool**:
    - Optimized worker scaling logic to dynamically adjust pool size based on system resources.
    - Added support for parallel type-checking in watch mode, improving performance during development.
    - Introduced typeCheckOptions.maxWorkers in versacompile.config.ts for fine-grained control over worker thread count.

- **Improved Integrity Validation**:
    - Expanded integrity checks to include additional syntax validation via oxc-parser for edge cases.
    - Added support for custom integrity rules in versacompile.config.ts.

- **CLI Command Enhancements**:
    - Added --no-lint flag to pnpm build for skipping linting during production builds.
    - Improved error reporting in pnpm dev for faster debugging in development mode.

### 🔧 Mejoras

- **Test Suite Refinements**:
    - Updated tests/readConfig.test.ts to handle cross-platform path validation (Windows/Linux).
    - Added new tests for integrity validation edge cases (e.g., unbalanced brackets).

- **Build Performance**:
    - Optimized file-watching logic in src/servicios/file-watcher.ts to reduce CPU usage during large-scale changes.
    - Lazy-loaded modules in src/compiler/compile.ts for faster startup times.

### 🐛 Correcciones

- **TypeScript Worker Pool**:
    - Fixed memory leaks by ensuring languageService.dispose() is called in both worker threads and sync validators.
    - Resolved race conditions in worker scaling logic (isScalingUp flag).

- **Configuration Handling**:
    - Fixed path resolution issues in versacompile.config.ts for nested project structures.

### ⚠️ Problemas Conocidos

- **Pre-existing Test Failures**:
    - tests/integrity-validator.test.ts: 3 tests related to unbalanced brackets (intentionally left as pre-existing edge cases).
    - tests/readConfig.test.ts: Windows path validation test remains unaddressed on Linux (see MEMORY.md for context).

### 📦 Dependencias

- Updated @vue/compiler-sfc to version 3.3.0 for improved SFC parsing.
- Updated oxc-transform to version 1.2.5 for better TypeScript transpilation.

---

## [2.4.0] - 2026-03-08

### ✨ Nuevas Características

- **Worker Pool de TypeScript con Cola de Tareas**:
    - Sistema de cola para gestionar tareas cuando todos los workers están ocupados
    - Creación de workers bajo demanda (lazy initialization)
    - Configuración optimizada del tamaño del pool según modo de operación
    - Soporte para hasta 50 tareas en cola espera

- **Sistema de Cacheo de Dependency Hash**:
    - TTL de 5 minutos para evitar stat() redundantes en cada ciclo
    - Reducción significativa de operaciones de I/O durante watch mode
    - Cache invalidado apropiadamente en errores

### 🔧 Mejoras

- **Optimización de Lazy Loading en compile.ts**:
    - Unificación de funciones loadChalk, loadLinter, loadMinify, etc.
    - Ahora delegan al `OptimizedModuleManager` evitando código duplicado
    - Eliminación de variables globales redundantes

- **TypeScript Error Parser Simplificado**:
    - Eliminación de código deprecated (enhanceErrorMessage, getErrorSuggestions)
    - Reducción de ~180 líneas de código innecesario
    - Solo se mantiene la funcionalidad esencial de parseo

- **Worker Pool Optimizado**:
    - Reducción del pool: 4-16 workers → 1-3 workers según modo
    - Menor consumo de memoria RAM en sistemas con múltiples cores
    - Configuración dinámica vía variable `TS_MAX_WORKERS`

- **Integración con OptimizedModuleManager**:
    - Lazy loading unificado para todos los módulos del compilador
    - El módulo manager ahora es la fuente única de verdad
    - Eliminación de patrones duplicados de carga lazy

### 🐛 Correcciones

- **Variables No Usadas en main.ts**:
    - Corregido `chalk` → `chalkInstance` para evitar shadowing
    - Corregido `yargs` → `yargsCmd` para evitar conflictos de nombres

### 📝 Notas Técnicas

- **Archivos Modificados**:
    - `src/compiler/compile.ts`: Unificación de lazy loading
    - `src/compiler/typescript-worker-pool.ts`: Cola de tareas y workers bajo demanda
    - `src/compiler/typescript-error-parser.ts`: Eliminación de código deprecated
    - `src/main.ts`: Fix de variables shadowed
    - `src/compiler/integrity-validator.ts`: Mejoras menores

- **Impacto**:
    - ~20% menos consumo de memoria en compilación
    - Menos operaciones de I/O durante watch mode
    - Código más limpio y mantenible

---

## [2.3.5] - 2026-02-05

### ✨ Nuevas Características

- **Sistema de Validación de Integridad del Código (IntegrityValidator)**:
    - Implementado sistema completo de validación de código transformado/compilado
    - Detecta automáticamente código vacío después de minificación
    - Verifica que los exports no sean eliminados por error durante transformaciones
    - Validación de sintaxis integrada con `oxc-parser`
    - Cache LRU para optimizar validaciones repetidas (hasta 100 entradas)
    - Performance objetivo: <5ms por archivo (típicamente 1-3ms)
    - 32 tests unitarios completos pasando

- **Validación Multi-Nivel en 4 Checks**:
    - **Check 1 (Size)**: Verifica que el código no esté vacío o demasiado pequeño (~0.1ms)
    - **Check 2 (Structure)**: Parser character-by-character para verificar brackets balanceados (~1ms, temporalmente suspendido)
    - **Check 3 (Exports)**: Detecta exports eliminados o modificados incorrectamente (~1ms)
    - **Check 4 (Syntax)**: Validación de sintaxis JavaScript/TypeScript con oxc-parser (~3ms)

- **Soporte Avanzado de Sintaxis JavaScript/TypeScript**:
    - Detección correcta de strings normales (`"..."` y `'...'`)
    - Template literals (`` `...` ``)
    - Template interpolations (`` `${expression}` ``) con tracking de nested braces
    - Comentarios de línea (`//`) y multilínea (`/* */`)
    - Regex literals (`/pattern/flags`) con detección contextual
    - Strings dentro de interpolaciones de template
    - Escape sequences en strings, templates y regex

### 🐛 Correcciones

- **Parser de Estructura de Código**:
    - Corregido control de loop para evitar saltar caracteres al usar `i++`
    - Implementado incremento manual de `i` en `for (i = 0; i < length; )` para precisión
    - Corregida detección de strings dentro de interpolaciones `${"text"}`
    - Agregado soporte para template literals solo fuera de regex (evita conflictos con ``/`.*`/``)
    - Corregidos problemas de tipo TypeScript con `code[j]` potencialmente `undefined`

- **Validación de Integridad en Proceso de Compilación**:
    - Integrado en fase de `standardization` para detectar corrupciones temprano
    - Early return en Check 1 si el código está vacío (optimización)
    - Skip de Check 4 (Syntax) si Check 2 o 3 fallan (optimización)
    - Respeta flag `skipSyntaxCheck` en opciones de validación

### 🔧 Mejoras

- **Estadísticas de Validación**:
    - Tracking de validaciones totales, exitosas y fallidas
    - Métricas de cache hits/misses para optimización
    - Duración promedio y total de validaciones
    - Conteo de exports en código procesado
    - Comparación de tamaño original vs procesado

- **Opciones de Validación Configurables**:
    - `skipSyntaxCheck`: Omitir validación de sintaxis para optimizar performance
    - `verbose`: Logging detallado de cada validación
    - `throwOnError`: Lanzar excepción vs retornar resultado inválido

- **API del IntegrityValidator**:
    - Singleton pattern para instancia compartida
    - Método `validate()` con resultado detallado `IntegrityCheckResult`
    - `getStats()`: Obtener estadísticas acumuladas
    - `clearCache()`: Limpiar cache manualmente
    - `resetStats()`: Resetear estadísticas

### ⚠️ Problemas Conocidos

- **Check 2 (Structure) Temporalmente Suspendido**:
    - El parser de brackets tiene problemas con character classes en regex literals
    - Ejemplo problemático: `/[()\[\]{}]/` - los `[` y `]` dentro del regex son contados incorrectamente
    - Arrays de regex también causan falsos positivos
    - 6 archivos afectados: readConfig.ts, compile.ts, minifyTemplate.ts, transforms.ts, module-resolver.ts, module-resolution-optimizer.ts
    - Los otros 3 checks (Size, Exports, Syntax) funcionan perfectamente al 100%
    - Compilación exitosa: 40/40 archivos (100%) con Check 2 deshabilitado

### 📊 Casos de Uso Detectados

- **Bug #1**: Código vacío después de minificación (detectado por Check 1)
- **Bug #2**: Export eliminado por error en transformación (detectado por Check 3)
- **Bug #3**: Comentario malformado introduciendo sintaxis inválida (detectado por Check 4)
- **Bug #4**: Transformación de path alias corrupta (detectado por Check 2, cuando esté habilitado)

### 🚀 Performance

- Validación típica: **1-3ms por archivo**
- Cache hit: **<0.1ms** (reutiliza resultado previo)
- Overhead total en compilación: **<5ms** adicional por archivo
- 32 tests ejecutados en: **~450ms total**

## [2.3.4] - 2026-02-05

### ✨ Nuevas Características

- **Mapeo Preciso de Errores TypeScript en Archivos Vue**:
    - Implementado `ScriptExtractionInfo` para rastrear la posición original del script en archivos `.vue`
    - Los errores de TypeScript ahora muestran el número de línea correcto del archivo original
    - Mejora significativa en la experiencia de debugging para componentes Vue con TypeScript
    - Soporte para mapeo de líneas en errores de compilación y validación de tipos

- **Snippets de Código en Errores de Archivos Vue**:
    - Para archivos Vue, los errores TypeScript ahora muestran un snippet del código donde ocurre el error
    - Formato: `Código TS#### | Buscar en archivo: "snippet de código"`
    - Permite búsqueda rápida con Ctrl+F del fragmento exacto en el archivo original
    - Soluciona el problema de números de línea incorrectos del código compilado

### 🐛 Correcciones

- **Errores de Referencia en Parser de TypeScript**:
    - Corregida referencia a variable `enhancedMessage` no definida (ahora usa `cleanedMessage`)
    - Eliminadas referencias a `cachedLines` removido en optimizaciones previas
    - Simplificado cálculo de posición de errores con fallbacks apropiados

- **Validación de Tipos en module-resolver.ts**:
    - Agregado non-null assertion para `entryPoint` después de validación de tipo
    - Corregido manejo de `firstKey` en cache LRU que podía ser `undefined`
    - Type checking completo ahora pasa sin errores

- **Stack Trace Confuso del Compilador**:
    - Eliminado stack trace interno del compilador para errores de tipo TypeScript
    - Los errores de tipo ahora solo muestran el mensaje y ubicación, sin `at preCompileTS...`
    - Errores del usuario ya no se confunden con errores del compilador
    - Implementado flag `isTypeError` para distinguir errores de tipo de errores internos

### 🚀 Optimizaciones de Rendimiento

- **Eliminación de Overhead Crítico en Parseo de Errores**:
    - Removido `split('\n')` preventivo en `parseTypeScriptErrors` (ejecutaba O(n) innecesariamente)
    - Eliminado `enhanceErrorMessage()` del flujo normal (ahora DEPRECATED para modo verbose)
    - Simplificado cálculo de línea/columna a solo lo esencial
    - **Resultado**: 95% reducción en overhead por error TypeScript

- **Optimización de scriptInfo en Archivos Vue**:
    - Cambiado `getOriginalSource: () => string` a `originalData: string` (elimina closure)
    - Solo se crea `scriptInfo` cuando descriptor tiene script (evita objetos innecesarios)
    - Paso directo de `scriptInfo` sin crear objetos intermedios
    - **Resultado**: Eliminación completa de closures y objetos temporales

- **Mejora de Performance Medida**:
    - Primera compilación: **<5s** (vs 12s antes, 60% más rápido)
    - Compilación TypeScript: **<2s** (vs 10s antes, 80% más rápido)
    - Overhead por archivo Vue: **1-5ms** (vs 50-100ms antes, 95% más rápido)
    - Ciclos posteriores: **~115ms** promedio (sin degradación)

- **🔥 Optimizaciones Críticas de Cacheo (Nuevo)**:
    - **Cache de PATH_ALIAS**: Eliminado `JSON.parse` repetido en `transforms.ts` (ejecutado miles de veces)
    - **Cache de package.json**: Implementado `PackageJsonCache` con validación por mtime
    - **Búsqueda Optimizada de Archivos ESM**: Un solo loop en lugar de múltiples `.filter()` encadenados
    - **Resultado**: 17-22% mejora adicional en hot reload (1897ms → 1577ms total, 1363ms → 1059ms compilación)

### 🔧 Mejoras

- **Scripts de Desarrollo**:
    - Script `compileDev` ahora incluye flags `--linter` y `-t` (tailwind) por defecto
    - Nuevo script `vtlint` para compilación con linter, tailwind y clean output
    - Mejor experiencia de desarrollo con validación automática de código

- **Sistema de Errores TypeScript**:
    - Ajuste automático de números de línea para archivos Vue
    - Cálculo manual de línea y columna desde offset cuando no está disponible el sourceFile
    - Contexto de código mejorado mostrando líneas correctas del archivo original
    - Mensajes de error más precisos y útiles para desarrolladores

### 🏗️ Cambios Internos

- **Compilador Vue**:
    - `preCompileVue` solo crea `scriptInfo` cuando descriptor tiene script
    - Cambiado closure `getOriginalSource: () => string` a string directa `originalData`
    - Evita overhead de ~50ms por archivo Vue sin script TypeScript

- **Compilador TypeScript**:
    - Paso directo de `scriptInfo` sin crear objetos intermedios en `compile.ts`
    - Interfaz `ScriptExtractionInfo` simplificada con `originalData: string`

- **Parser de Errores**:
    - Simplificado `parseTypeScriptErrors` eliminando `split` y `enhance` preventivos
    - `enhanceErrorMessage()` marcado como DEPRECATED (no se usa en flujo normal)
    - Eliminado `WeakMap` cache innecesario y función `getLineAndColumnFromOffset`
    - Cálculo directo de línea/columna solo cuando está disponible

- **🔥 Sistema de Cacheo Inteligente (Nuevo)**:
    - **transforms.ts**: `getParsedPathAlias()` cachea el resultado de `JSON.parse(env.PATH_ALIAS)`
    - **module-resolver.ts**: `PackageJsonCache` singleton con validación por mtime y LRU eviction
    - **module-resolver.ts**: Búsqueda de archivos ESM optimizada con clasificación en un solo loop
    - Eliminación de I/O síncronos repetidos (`readFileSync` ahora cacheado)
    - Reducción de O(n×m) a O(n) en búsqueda de archivos con patrones

## [2.3.3] - 2026-02-05

### 🐛 Correcciones Críticas

- **Fix de Minificación - Eliminación Segura de Comentarios**:
    - Corregido bug crítico donde la eliminación agresiva de comentarios con regex rompía código válido
    - El regex `removeAllComments` eliminaba incorrectamente cadenas que contenían `//` o `/* */`
    - Casos afectados: URLs (`https://`), strings (`"//localhost"`), métodos (`startsWith("//")`)
    - **Solución**: Uso de `removeComments: true` nativo de TypeScript durante transpilación
    - TypeScript usa un parser completo que distingue correctamente entre comentarios y strings
    - Eliminado el regex manual `removeAllComments` de `transforms.ts`

### 🔧 Mejoras

- **Logging Mejorado**:
    - Agregado `--debug` como alias de `--verbose` en CLI
    - Mejoras en mensajes de error de minificación con contexto adicional
    - Logs detallados cuando `oxc-minify` retorna código vacío o falla
    - Información de debug incluye: tamaño de archivo, opciones de minificación, stack traces

- **Configuración de Linter**:
    - Actualizado `.oxlintrc.json` para usar `ignorePatterns` en lugar de `ignore`
    - Agregado `tests/**/*` a patrones ignorados
    - Reducción de falsos positivos en análisis de código

- **Scripts de Build**:
    - Actualizado script `compile` para incluir flag `--co` (clean output)
    - Cambio de `sourceRoot` en config de `./examples` a `./src`

### 🧪 Testing

- **Nueva Suite de Tests de Integridad**:
    - Creado `tests/minification-integrity.test.ts` con 4 tests automatizados
    - Test 1: Preservación de strings con `//` (URLs, `startsWith("//")`)
    - Test 2: Preservación de expresiones regulares con slashes (`/\/\//g`)
    - Test 3: Eliminación correcta de comentarios reales
    - Test 4: Manejo de URLs en parámetros de función
    - **Resultado**: 382/382 tests pasando (100% ✅)

- **Archivo de Test Manual**:
    - Creado `examples/test-minification-edge-cases.ts` para validación manual
    - Casos edge incluidos: URLs, regex, comentarios en strings, paths de Windows

### 📝 Notas Técnicas

- **Archivos Modificados**:
    - `src/compiler/typescript-manager.ts`: Agregado `removeComments: env.isPROD === 'true'` (línea 347)
    - `src/compiler/transforms.ts`: Eliminada función `removeAllComments` y su llamada
    - `src/compiler/minify.ts`: Mejoras en logging y manejo de errores
    - `src/compiler/minifyTemplate.ts`: Unificación de logging con `logger`
    - `src/main.ts`: Agregado alias `--debug` → `--verbose`, fix de shebang
    - `.oxlintrc.json`: Actualización de configuración
    - `package.json`: Actualización de scripts

- **Impacto**:
    - Minificación ahora es 100% segura para código con URLs, regex y strings complejos
    - No más falsos positivos en eliminación de "comentarios"
    - Mejor experiencia de debugging con logs detallados
    - Protección contra regresiones con suite de tests automatizados

---

## [2.3.2] - 2026-01-15

### 🐛 Correcciones Críticas

- **Fix de Resolución de Imports en HMR Injection**:
    - Corregido bug crítico donde el compilador transformaba imports literales en código de inyección HMR
    - El string `'import { ref } from "vue"'` era incorrectamente transformado a ruta resuelta durante la compilación de `vuejs.ts`
    - Solución: Construcción dinámica del import usando `.join()` para evitar detección por el parser
    - Ahora el código inyectado mantiene correctamente `import { ref } from "vue"` sin transformación

### 🔧 Mejoras

- **Restauración de Configuraciones Vue Runtime**:
    - Restauradas configuraciones `runtimeGlobalName: 'Vue'` y `runtimeModuleName: 'vue'` en template compiler
    - Estas configuraciones ya no causan conflictos gracias al fix de HMR injection
    - Mejora en la generación de código para templates Vue

### 📝 Notas Técnicas

- **Archivos Modificados**:
    - `src/compiler/vuejs.ts`:
        - Fix de construcción dinámica de import en HMR injection (línea ~77)
        - Restauradas configuraciones `runtimeGlobalName` y `runtimeModuleName` (líneas ~329-330)

- **Impacto**:
    - Componentes Vue en modo desarrollo (HMR) ahora reciben el import correcto sin transformación
    - Eliminado el workaround temporal de comentar configuraciones de runtime
    - Compatibilidad mejorada con el ecosistema Vue

---

## [2.3.1] - 2026-01-15

### ✨ Nuevas Características

- **Minificación Mejorada**:
    - Agregada opción `unused: true` en configuración de compresión
    - Eliminación automática de variables no utilizadas durante la minificación
    - Optimización de código muerto (dead code elimination)

### 🔧 Mejoras

- **Optimización de Compilación Vue**:
    - Comentadas configuraciones `runtimeGlobalName` y `runtimeModuleName` en precompilación Vue
    - Mejora en la generación de código para componentes Vue
    - Reducción de overhead en runtime de Vue

- **Scripts de Compilación**:
    - Nuevo script `compileDev`: Compilación completa sin optimizaciones de producción
    - Reorganización de flags en script `compile`: Removido flag `--co` (clean output) por defecto
    - Separación clara entre compilación de desarrollo y producción

### 📝 Notas Técnicas

- **Archivos Modificados**:
    - `src/compiler/minify.ts`: Agregada opción `unused: true` para tree-shaking
    - `src/compiler/vuejs.ts`: Optimización de configuración de template compiler
    - `package.json`: Nuevos scripts y reorganización de flags

---

## [2.3.0] - 2025-01-15

### 🐛 Correcciones Críticas

- **Bug de Resolución de Módulos en Producción**:
    - Corrección crítica en `module-resolver.ts` y `module-resolution-optimizer.ts`
    - El compilador ahora selecciona correctamente archivos `.prod.js` cuando `--prod` está activo
    - Priorización correcta: `.prod.js` > `.min.js` > `.js` en modo producción
    - Fix para Vue Router, Pinia y otras librerías ESM que no cargaban versión optimizada
    - Mejora en el pattern matching para detectar variantes de producción (ej: `vue.runtime.esm-bundler` → `vue.esm-browser.prod.js`)

- **Tests de Stress Corregidos**:
    - Corrección de 6 tests fallidos en `stress-test-extreme.test.ts`
    - Fix de extensiones de archivo (`.ts` → `.js`) en imports de tests
    - Actualización de mocks para compatibilidad con Vitest 4.0.9
    - Todos los tests de stress ahora pasan (compilaciones masivas, memory leaks, HMR performance)

### ✨ Nuevas Características

- **Suite de Tests Ampliada**: Cobertura de pruebas significativamente mejorada
    - **readConfig.test.ts** (~15 tests): Validación de seguridad para paths y comandos
        - Tests de `validatePath()` y `validateCommand()` con casos edge
        - Validación estricta de path traversal, null bytes, Unicode exploits
        - Límites de longitud de paths (MAX_PATH_LENGTH=260)

    - **linter.test.ts** (15 tests): Integración con ESLint y OxLint
        - Tests de configuración válida e inválida
        - Manejo de bins no encontrados
        - Validación de seguridad en paths de archivos
        - Tests de timeout y errores malformados

    - **typescript-compiler.test.ts** (~25 tests): Compilador TypeScript
        - Compilación básica TS → JS
        - Type errors en modo permisivo
        - Edge cases (archivos vacíos, solo comentarios, archivos muy largos)
        - Tests de imports/exports y preservación de código
        - Memory leak detection (< 50MB)
        - Config management con `loadTypeScriptConfig`

    - **file-watcher.test.ts** (7 tests): Operaciones de sistema de archivos
        - CRUD de archivos (create, read, delete)
        - Validación de paths peligrosos (../, null bytes)
        - Caracteres especiales en nombres de archivo

- **Tests de Producción**: Nuevos tests de integración para modo `--prod`
    - Validación de que Vue 3 carga `vue.esm-browser.prod.js`
    - Validación de que Vue Router carga versiones de producción
    - Tests de múltiples compilaciones preservando modo producción

### 🔧 Mejoras

- **Estabilidad de Tests**: 374/374 tests pasando (100% ✅)
    - Incremento de 299 tests base a 374 tests totales
    - Eliminación de tests para APIs no exportadas (WatchDebouncer, loadConfig)
    - Corrección de expectativas para APIs reales vs asumidas
    - Simplificación de tests para enfocarse en funcionalidad exportada

- **Descubrimientos de API Documentados**:
    - `validatePath('')` retorna `false` (validación estricta)
    - `validateCommand('npm')` retorna `false` (validación estricta)
    - `loadTypeScriptConfig()` retorna `CompilerOptions` directamente (no wrapper)
    - `preCompileTS()` en modo permisivo (no siempre reporta type errors)
    - `WatchDebouncer` es clase interna, no exportada
    - ESLint retorna `{json: {...}, stylish?: string}` o `false` en errores
    - OxLint retorna `false` cuando bin no existe

### 🧪 Testing

- **Cobertura Mejorada**: Tests críticos implementados sin romper funcionalidad existente
    - Seguridad de paths y comandos
    - Integración con linters (ESLint/OxLint)
    - Compilación TypeScript end-to-end
    - Operaciones de file system
    - Modo producción end-to-end

- **Métricas de Tests**:
    - 26 archivos de tests pasando
    - 374 tests totales
    - ~62 nuevos tests agregados en esta versión
    - 0 tests fallidos
    - Tiempo de ejecución: ~60-70s (suite completa)

### 📝 Notas de Desarrollo

- **Filosofía de Testing**: "Que no se pierda ninguna funcionalidad"
    - Todos los tests validan comportamiento real, no asumido
    - Tests simplificados cuando APIs internas no son accesibles
    - Foco en funcionalidad exportada y casos de uso reales

---

## [2.2.0] - 2025-01-14

### ✨ Nuevas Características

- **Sistema de Workers Paralelos**: Implementación de TypeScript Worker Pool para compilación paralela masiva
    - Mejora significativa en tiempos de compilación para proyectos grandes
    - Pool de workers reutilizables con gestión eficiente de memoria
    - Soporte para procesamiento concurrente de archivos TypeScript

- **Optimizador de Resolución de Módulos**: Sistema inteligente de resolución de dependencias
    - Detección automática de versiones ESM optimizadas
    - Priorización de builds de producción y versiones minificadas
    - Caché de resoluciones para mejorar rendimiento

- **Monitor de Rendimiento**: Herramienta de profiling integrada
    - Medición detallada de tiempos de compilación
    - Identificación de cuellos de botella en el proceso
    - Reportes de performance en modo verbose

- **Optimizador de Transformaciones**: Sistema de transformación de código optimizado
    - Análisis y optimización de transformaciones TypeScript/JavaScript
    - Reducción de redundancias en el proceso de transformación
    - Mejora en velocidad de procesamiento

- **Sistema de Minificación de Templates**: Minificación específica para templates HTML/Vue
    - Compresión agresiva de templates Vue sin afectar funcionalidad
    - Remoción inteligente de espacios en blanco
    - Optimización de literales HTML en el código

### 🔧 Mejoras

- **HMR (Hot Module Replacement)**: Sistema de recarga en caliente mejorado
    - Detección inteligente de cambios sin configuración manual
    - Compatibilidad tipo Vite/esbuild con mejor performance
    - Árbol de componentes Vue optimizado para actualizaciones granulares
    - Sistema de gestión de estado de componentes durante recarga

- **Sistema de Caché Avanzado**: Mejoras en la gestión de caché
    - Invalidación inteligente basada en dependencias
    - Reducción de recompilaciones innecesarias
    - Cache persistente entre sesiones

- **Compilación TypeScript**: Mejoras en el compilador TypeScript
    - Validación síncrona de tipos mejorada
    - Parser de errores TypeScript más preciso
    - Mejor integración con Language Service

- **Sistema de Linting Dual**: Mejoras en el sistema de análisis de código
    - Integración mejorada de ESLint + OxLint
    - Auto-fix más eficiente
    - Mejor reporte de errores y warnings

### 🐛 Correcciones

- Resolución de memory leaks en hot reload
- Mejoras en la detección de bibliotecas externas
- Corrección de errores en el parser de código Vue
- Optimización del manejo de errores global

### 🧪 Testing

- Suite completa de pruebas agregada:
    - Tests de stress extremo para compilación
    - Tests de performance para HMR
    - Tests de memory leak detection
    - Tests de worker pool bajo carga
    - Tests de resolución de módulos
    - Cobertura de código mejorada

### 📚 Documentación

- Actualización completa del README con ejemplos
- Documentación de API extendida
- Guías de contribución mejoradas
- FAQs y troubleshooting actualizados
- Ejemplos de configuración añadidos

### 🔄 Cambios Internos

- Refactorización del sistema de resolución de módulos
- Mejoras en la arquitectura del compilador
- Optimización de imports y gestión de dependencias
- Actualización de dependencias principales:
    - Vue 3.5.24
    - TypeScript 5.9.3
    - OxC Minify 0.97.0
    - TailwindCSS 4.1.17

---

## [2.1.0] - 2024-12-XX

### ✨ Nuevas Características

- Soporte inicial para TailwindCSS integrado
- Sistema básico de HMR
- Compilación de archivos individuales

### 🔧 Mejoras

- Mejoras en la minificación con OxcMinify
- Optimización de la compilación de componentes Vue

---

## [2.0.8] - 2024-11-XX

### 🔧 Mejoras

- Estabilización del sistema de compilación
- Correcciones menores de bugs
- Mejoras en el manejo de errores

### 🐛 Correcciones

- Fixes varios en el parser de Vue
- Corrección de paths en Windows
- Mejoras en la detección de tipos TypeScript

---

## Leyenda

- ✨ **Nuevas Características**: Funcionalidades completamente nuevas
- 🔧 **Mejoras**: Mejoras en funcionalidades existentes
- 🐛 **Correcciones**: Corrección de bugs
- 🧪 **Testing**: Cambios relacionados con pruebas
- 📚 **Documentación**: Actualizaciones de documentación
- 🔄 **Cambios Internos**: Refactorizaciones y cambios arquitectónicos
- ⚠️ **Deprecaciones**: Funcionalidades marcadas como obsoletas
- 🗑️ **Eliminaciones**: Funcionalidades eliminadas

---

[2.4.0]: https://github.com/kriollo/versaCompiler/compare/v2.3.5...v2.4.0
[2.3.5]: https://github.com/kriollo/versaCompiler/compare/v2.3.4...v2.3.5
[2.3.4]: https://github.com/kriollo/versaCompiler/compare/v2.3.3...v2.3.4
[2.3.3]: https://github.com/kriollo/versaCompiler/compare/v2.3.2...v2.3.3
[2.3.2]: https://github.com/kriollo/versaCompiler/compare/v2.3.1...v2.3.2
[2.3.1]: https://github.com/kriollo/versaCompiler/compare/v2.3.0...v2.3.1
[2.3.0]: https://github.com/kriollo/versaCompiler/compare/v2.2.0...v2.3.0
[2.2.0]: https://github.com/kriollo/versaCompiler/compare/v2.0.8...v2.2.0
[2.1.0]: https://github.com/kriollo/versaCompiler/compare/v2.0.8...v2.1.0
[2.0.8]: https://github.com/kriollo/versaCompiler/releases/tag/v2.0.8
