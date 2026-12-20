# ⚡ Modo Vapor (Vue 3.6) y HMR oficial

Guía de qué gana Vapor, cómo lo implementa VersaCompiler y cómo migrar otros
proyectos. Estado: rama `feat/vue36-vapor`, Vue 3.6 todavía en RC.

---

## 1. Qué es Vapor y qué gana

- **VDOM**: cada actualización re-ejecuta el render, crea un árbol de vnodes y
  hace diff contra el anterior para decidir qué tocar del DOM.
- **Vapor**: el compilador convierte el template en operaciones directas sobre
  el DOM (`template`, `txt`, `setText`, `on`, `renderEffect`…). No hay vnodes ni
  diff: cada efecto actualiza solo el nodo del que depende.

### Benchmark real (versaTodo, mismo componente en ambos modos)

Lista de 500 filas; 10 updates masivos (todas las filas) y 200 updates
puntuales (una fila). Mediana de 5 corridas, mismo runtime
`vue.runtime-with-vapor`, build de desarrollo, Chromium headless:

| Métrica                        | VDOM    | Vapor  | Diferencia                  |
| ------------------------------ | ------- | ------ | --------------------------- |
| Montaje inicial                | 1.4 ms  | 1.6 ms | +14% (Vapor algo más lento) |
| 10 updates masivos (500 filas) | 7.8 ms  | 6.2 ms | **−20%**                    |
| 200 updates puntuales          | 55.6 ms | 0.4 ms | **−99.3%**                  |

Lectura: el montaje queda prácticamente igual, el update masivo mejora ~20% y
el update puntual es donde Vapor arrasa: VDOM re-renderiza y diffea las 500
filas en cada tick; Vapor toca solo la fila afectada.

> Caveat: microbenchmark en dev build (sin minificar). Los valores absolutos
> cambian en producción y con otro hardware, pero la tendencia se mantiene.

---

## 2. Requisitos

- `vue >= 3.6` instalado en el proyecto consumidor (el modo Vapor lo compila su
  propio `vue/compiler-sfc`; VersaCompiler lo resuelve con `createRequire`).
- El runtime de `vue` debe ser `vue/dist/vue.runtime-with-vapor.esm-browser.js`
  (dev) o `.prod.js`. VersaCompiler lo resuelve automáticamente cuando Vapor
  está activo.
- Un solo Vue en la app: no importes `vue` desde otra copia (vendor duplicado,
  import map distinto, etc.).
- La app se monta con `createVaporApp` o, si convive con VDOM, con
  `vaporInteropPlugin`.

---

## 3. Cómo activarlo

### Por componente (recomendado para migraciones parciales)

```vue
<script setup vapor lang="ts">
    // ...
</script>
<template>
    <!-- ... -->
</template>
```

o, en un SFC sin script:

```vue
<template vapor>...</template>
```

El atributo convierte **solo ese SFC** a Vapor. El resto del proyecto sigue en
VDOM, compartiendo el mismo runtime with-vapor. `vapor` en `<template>` o
`<script setup>` hace que VersaCompiler detecte el uso al arrancar y sirva el
runtime with-vapor para todo el proyecto.

### Global (todo el proyecto)

```ts
// versacompile.config.ts
import { defineConfig } from 'versacompiler/config';

export default defineConfig({
    vapor: true,
    // ...
});
```

Con `vapor: true` se compilan en Vapor todos los SFC con `<script setup>` o
solo `<template>`. Los SFC con `<script>` normal (Options API) se quedan en
VDOM con un aviso.

---

## 4. Qué hace VersaCompiler

### Compilación (`src/compiler/vuejs.ts`)

- Detecta Vapor por el atributo suelto `vapor` en `<script setup vapor>` /
  `<template vapor>` (no confunde `v-if="vapor"`, `#vapor` ni `vaporMode`) o por
  `env.VAPOR_FORCE_ALL` (config `vapor: true`).
- Usa el `vue/compiler-sfc` del proyecto, no el que trae VersaCompiler.
- `compileScript({ vapor: true, genDefaultAs: '__versa_sfc__' })` +
  `compileTemplate({ vapor: true })`.
- Ensambla `__versa_sfc__.render = render`, `__scopeId`, `__hmrId`,
  `__hmrScriptId` y un único `export default __versa_sfc__`.
- Soporta SFC solo `<template vapor>` y conserva los bindings de componentes
  importados (`_createComponent($setup.Child)`, no `_createAssetComponent`).
- No inyecta `versaComponentKey` ni `:key` en Vapor.
- El `id` del componente es estable (sha1 de la ruta relativa), compartido por
  `__scopeId` y `__hmrId` (antes era `Math.random()`).

### Runtime (`src/utils/module-resolver.ts`)

- Si `env.VAPOR === 'true'`, `vue` resuelve a
  `vue.runtime-with-vapor.esm-browser(.prod).js`.
- La misma regla aplica en el optimizador de resolución de módulos
  (`src/compiler/module-resolution-optimizer.ts`), que tiene su propio índice.
- Si el proyecto no tiene `vue >= 3.6`, compilar un SFC Vapor lanza:
  `Vapor mode requiere vue >= 3.6 instalado en el proyecto (detectado: ...)`.

### HMR (`src/hrm/VueHRM.js`, `src/hrm/initHRM.js`)

Usa el runtime oficial de Vue (`__VUE_HMR_RUNTIME__`, disponible desde 3.x,
también en 3.5):

- `rerender(id, render)`: ediciones solo de template/estilos → conserva el
  estado del setup.
- `reload(id, newDef)`: cambios de script o dependencia → re-ejecuta setup.
- En VDOM, `rerender` se usa en ediciones solo de template/estilos; los cambios
  de script siguen por la actualización in-place existente (fallback).
- `__hmrScriptId` (sha1 de **ambos** bloques `<script>` y `<script setup>`,
  más las variables `v-bind()` de `<style>` y, en VDOM, los componentes que
  registra el template) distingue template-only de script. Por eso editar un
  `v-bind()` del CSS o empezar a usar en el template un componente ya
  importado hace `reload` y no `rerender`. `_reloadVueByPath` fuerza `reload` cuando
  cambia una dependencia.
- Sin runtime oficial, Vapor cae a recarga completa de página.

---

## 5. Migración paso a paso (otros proyectos)

### 5.1 Preparar dependencias

```bash
# Vue 3.6 en el proyecto (RC al momento de escribir esto)
pnpm add vue@3.6.0-rc.20
pnpm add -D @vue/compiler-dom@3.6.0-rc.20 @vue/reactivity@3.6.0-rc.20 \
    @vue/runtime-core@3.6.0-rc.20 @vue/runtime-dom@3.6.0-rc.20
```

VersaCompiler debe ser la versión con soporte Vapor (link local o release
nueva). Nota: en entornos sin `pnpm` en PATH, usa `corepack pnpm`.

### 5.2 Montar la app

App Vapor pura:

```ts
import { createVaporApp } from 'vue';
import App from './App.vue';

createVaporApp(App).mount('#app');
```

App mixta (VDOM + Vapor), el caso típico al migrar por partes:

```ts
import { createApp, vaporInteropPlugin } from 'vue';
import Root from './Root.vue';

const app = createApp(Root);
app.use(vaporInteropPlugin); // Vapor dentro de VDOM y VDOM dentro de Vapor
app.mount('#app');
```

No asignes `app.config.compilerOptions` con el runtime with-vapor: es
runtime-only y Vue avisa que esas opciones se ignoran (los templates ya vienen
compilados por VersaCompiler).

### 5.3 Convertir componentes

1. Migra primero hojas simples: `<script setup vapor>`.
2. Compila todo: `versacompiler --all --cc -y` (o `pnpm compile`).
3. Abre la página y prueba interacción real.
4. Sigue con componentes que tengan dependencias VDOM; el interop las cubre.
5. Deja en VDOM lo que no soporte Vapor (Options API, SSR).

Para migrar todo de una: `vapor: true` en la config.

### 5.4 Reiniciar el watcher

`env.VAPOR` se calcula al arrancar (config y escaneo de `sourceRoot`). Si agregas
el primer atributo `vapor` con el watcher ya corriendo, **reinícialo**: si no,
puede compilar componentes Vapor importando el runtime VDOM y romper la app con
dos instancias de Vue.

### 5.5 Verificar

```bash
versacompiler --all -t -y   # tipos
versacompiler --all --cc -y  # compilación
```

- Si antes compilaste en `--prod` sin Vapor, borra `<outDir>/vendor/vue/`: el
  `vue.esm-browser.prod.js` viejo queda ahí aunque ya nadie lo importe.
- Busca imports al build VDOM que hayan quedado de compilados huérfanos
  (archivos en `outDir` cuyo `.vue` ya no existe):
  `grep -rl "vue/dist/vue.esm-browser" <outDir>`.
- En el navegador: consola sin `Vapor component found in vdom tree...`
  (falta `vaporInteropPlugin`), sin `Missing required prop` nuevos.
- HMR: edita solo el template → el estado se conserva; edita el script → el
  estado se reinicia. Ambos sin recargar la página.

---

## 6. Problemas comunes

| Síntoma                                                                                                               | Causa                                                     | Solución                                                                                                                                            |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Vapor mode requiere vue >= 3.6`                                                                                      | El proyecto tiene Vue < 3.6                               | Actualiza `vue` en el proyecto consumidor                                                                                                           |
| `Vapor component found in vdom tree but vapor-in-vdom interop was not installed`                                      | Falta el plugin                                           | `app.use(vaporInteropPlugin)`                                                                                                                       |
| `The compilerOptions config option is only respected when using a build of Vue.js that includes the runtime compiler` | `app.config.compilerOptions` con runtime-only             | Elimina esas asignaciones                                                                                                                           |
| Helpers Vapor `undefined` / dos warnings de versión de Vue                                                            | Dos instancias de Vue (imports a builds distintos)        | Unifica todos los imports al runtime with-vapor                                                                                                     |
| HMR no conecta y overlay `Falló HMR de BrowserSync`                                                                   | CSP estricta bloquea el snippet inline de BrowserSync     | VersaCompiler inyecta el cliente como script externo (`buildBrowserSyncSnippet`); si la URL del cliente usa `HOST` (modo snippet) se deja el inline |
| `EEXIST: symlink ... typescript` al correr `-t`                                                                       | Symlink roto/viejo en `node_modules/.cache/versacompiler` | Corregido: el worker limpia y recrea el link (`rmSync` + `symlinkSync`)                                                                             |
| Cientos de errores de tipos en un bundle de `vendor`                                                                  | `checkJs` revisa JS minificado de terceros                | Corregido: se filtran diagnósticos de JS en `vendor/` y `node_modules/`                                                                             |

---

## 7. Validación realizada

- Suite de VersaCompiler: **58 archivos / 584 tests en verde**
  (`tests/vapor.test.ts`, `tests/vuehrm-official.test.ts`,
  `tests/project-type-checker.test.ts`, `tests/browserSync.test.ts`,
  `tests/readConfig.test.ts`).
- Typecheck del compilador OK.
- versaTodo con Vue 3.6: 87 archivos compilados sin errores.
- Navegador real (Playwright + Chromium):
    - Componente Vapor montado con `createVaporApp`: render, click y estilos.
    - Componente Vapor dentro de app VDOM con interop: render y click.
    - HMR Vapor: template → `rerender` conserva estado; script → `reload`
      reinicia estado; sin recargar la página.
    - Página de tableros Vapor dentro de la app VDOM: renderiza completa sin
      errores.
- `versacompiler --all -t` en versaTodo: sin errores ni advertencias.

---

## 8. Estado y limitaciones

- Vue 3.6 sigue en RC; Vapor puede cambiar.
- VersaCompiler no soporta SSR ni Options API en Vapor.
- El HMR oficial depende de `__VUE_HMR_RUNTIME__`; en Vue 3.5 existe para
  VDOM (`createRecord`/`rerender`/`reload`) y Vapor necesita 3.6.
- El atributo convierte solo ese componente; la opción `vapor: true` fuerza
  todo el proyecto.
- Los benchmarks son microbenchmarks en dev; mide tu app real antes de decidir.
