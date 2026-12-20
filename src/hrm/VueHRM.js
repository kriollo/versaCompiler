/**
 * @typedef {Object} TreeNode
 * @property {string} name - Nombre del componente
 * @property {Object} instancia - Instancia del componente Vue
 * @property {TreeNode[]} children - Nodos hijos
 * @property {TreeNode|null} parent - Nodo padre
 * @property {boolean} isRoot - Si es el nodo raíz
 * @property {string} [from] - Origen del nodo
 */

import { obtenerInstanciaVue } from './getInstanciaVue.js';

/**
 * @typedef {Object} VNode
 * @property {Object} [type] - Tipo del VNode
 * @property {Object} [component] - Componente asociado
 * @property {VNode[]} [children] - VNodes hijos
 * @property {VNode[]} [dynamicChildren] - VNodes dinámicos
 * @property {Object} [suspense] - Objeto suspense
 */

/**
 * @typedef {Object} ComponentInstance
 * @property {Object} type - Tipo del componente
 * @property {string} [type.name] - Nombre del tipo
 * @property {string} [type.__name] - Nombre alternativo del tipo
 * @property {Object} [components] - Componentes registrados
 * @property {VNode} subTree - Subárbol del componente
 * @property {Object} [proxy] - Proxy del componente
 * @property {Function} [proxy.$forceUpdate] - Función de actualización forzada
 * @property {Function} [update] - Función de actualización
 * @property {Object} [ctx] - Contexto del componente
 * @property {Object} [ctx._] - Contexto interno del componente
 * @property {Object} [ctx._.setupState] - Estado del setup del componente
 * @property {number} [ctx._.setupState.versaComponentKey] - Clave del componente para HMR
 */

/**
 * @typedef {Object} ComponentInfo
 * @property {string} normalizedPath - Ruta normalizada del componente
 * @property {string} nameFile - Nombre del archivo del componente
 * @property {boolean} [forceReload] - Fuerza `reload` aunque el script no haya cambiado
 */

/**
 * @typedef {Object} VueApp
 * @property {ComponentInstance} [_instance] - Instancia principal de la aplicación
 */

/**
 * Busca nodos en el árbol por nombre de instancia
 * @param {TreeNode} tree - Árbol de componentes
 * @param {string} instance - Nombre de la instancia a buscar
 * @returns {TreeNode[]} Array de nodos encontrados
 */
function findNodeByInstance(tree, instance) {
    const matches = [];
    /**
     * @param {TreeNode} node - Nodo a buscar recursivamente
     */
    function searchRecursively(node) {
        if (node.name === instance) {
            matches.push(node);
        }
        for (const child of node.children) {
            searchRecursively(child);
        }
    }

    searchRecursively(tree);
    return matches;
}
/**
 * Obtiene el camino desde un nodo hasta la raíz
 * @param {TreeNode|null} node - Nodo inicial
 * @returns {TreeNode[]} Camino desde el nodo hasta la raíz
 */
function getPathToRoot(node) {
    const path = [];
    while (node) {
        path.push(node);
        node = node.parent;
    }
    return path; // Ordenado desde hijo hasta raíz
}

/**
 * Encuentra componentes recursivamente dentro de un VNode
 * @param {VNode} vnode - VNode a explorar
 * @param {TreeNode} parentTreeNode - Nodo padre en el árbol
 */
function recursivelyFindComponentsInVNode(vnode, parentTreeNode) {
    if (!vnode || typeof vnode !== 'object') {
        return;
    }
    if (vnode?.type.name === 'Suspense') {
        const childComponentInstance = vnode?.suspense.activeBranch;
        const childTreeNode = {
            name: vnode?.type.name,
            instancia: childComponentInstance,
            children: [],
            parent: parentTreeNode,
            isRoot: false,
        };
        parentTreeNode.children.push(childTreeNode);
        recursivelyFindComponentsInVNode(childComponentInstance, childTreeNode);
    } else if (vnode.component) {
        const childComponentInstance = vnode.component;

        let componentName = 'Anonymous';
        if (childComponentInstance.type) {
            if (childComponentInstance.type.name) {
                componentName = childComponentInstance.type.name;
            } else if (childComponentInstance.type.__name) {
                componentName = childComponentInstance.type.__name;
            } else if (typeof childComponentInstance.type === 'function') {
                const funcName = childComponentInstance.type.name;
                if (funcName && funcName !== 'Anonymous function') {
                    componentName = funcName;
                }
                // Heurísticas para componentes comunes de Vue
                const typeStr = childComponentInstance.type.toString();
                if (typeStr.includes('BaseTransition')) {
                    componentName = 'Transition';
                } else if (typeStr.includes('KeepAlive')) {
                    componentName = 'KeepAlive';
                } else if (typeStr.includes('Suspense')) {
                    componentName = 'Suspense';
                }
            }
        }

        const childTreeNode = {
            name: componentName,
            instancia: childComponentInstance,
            children: [],
            parent: parentTreeNode,
            isRoot: false,
        };
        parentTreeNode.children.push(childTreeNode);
        traverseComponentInstance(childComponentInstance, childTreeNode);
    } else {
        const childrenToExplore = vnode.children || vnode.dynamicChildren;
        if (Array.isArray(childrenToExplore)) {
            childrenToExplore.forEach(childVNode => {
                recursivelyFindComponentsInVNode(childVNode, parentTreeNode);
            });
        }
    }
}

/**
 * Recorre una instancia de componente y construye el árbol
 * @param {ComponentInstance} componentInstance - Instancia del componente
 * @param {TreeNode} currentTreeNode - Nodo actual del árbol
 */
function traverseComponentInstance(componentInstance, currentTreeNode) {
    const subTreeVNode = componentInstance.subTree;

    if (!subTreeVNode) {
        return;
    }

    recursivelyFindComponentsInVNode(subTreeVNode, currentTreeNode);
}

/**
 * Construye el árbol de componentes desde una instancia raíz
 * @param {ComponentInstance} componentRootInstance - Instancia raíz del componente
 * @returns {TreeNode|null} Árbol de componentes o null si falla
 */
export const buildComponentTree = componentRootInstance => {
    if (!componentRootInstance || !componentRootInstance.type) {
        console.warn(
            'No se pudo construir el árbol de componentes: instancia inválida',
        );
        return null;
    }
    const tree = {
        name:
            componentRootInstance.type?.name ||
            componentRootInstance.type?.__name ||
            'Anonymous',
        instancia: componentRootInstance,
        children: [],
        parent: null,
        isRoot: true,
        from: 'root',
    };
    traverseComponentInstance(componentRootInstance, tree);

    return tree;
};

/**
 * Intenta forzar la actualización de una instancia de componente
 * @param {ComponentInstance} instance - Instancia del componente a actualizar
 * @returns {boolean} True si la actualización fue exitosa, false en caso contrario
 */
function tryForceUpdate(instance) {
    if (!instance) {
        return false;
    }
    if (instance.proxy && typeof instance.proxy.$forceUpdate === 'function') {
        instance.proxy.$forceUpdate();
        if (typeof instance.update === 'function') {
            instance.update();
        }
        // buscar una variable en el componente que se llame versaComponentKey y sumarle 1
        const setupState = instance.ctx?._?.setupState;
        if (setupState?.versaComponentKey !== undefined) {
            setupState.versaComponentKey++;
        }
        return true;
    }
    if (typeof instance.update === 'function') {
        const setupState = instance.ctx?._?.setupState;
        if (setupState?.versaComponentKey !== undefined) {
            setupState.versaComponentKey++;
        }
        instance.update();
        return true;
    }
    return false;
}

/**
 * Limpia los caches internos de Vue para una definición de componente.
 * Necesario para que Vue detecte el cambio de props/emits/options.
 * @param {Object} appContext - Contexto de la app Vue (instance.appContext)
 * @param {Object} componentDef - Definición del componente
 */
function clearVueCaches(appContext, componentDef) {
    if (!appContext || !componentDef) return;
    try {
        appContext.propsCache?.delete(componentDef);
        appContext.emitsCache?.delete(componentDef);
        appContext.optionsCache?.delete(componentDef);
    } catch {
        // Los caches pueden no existir en todas las versiones de Vue
    }
}

/**
 * Actualiza una instancia de componente Vue en-place con la nueva definición.
 * Muta el objeto `instance.type` directamente para que TODAS las referencias
 * a la definición (incluidas las capturadas en closures de render functions
 * de componentes padre que hacen import estático) vean la nueva versión.
 *
 * @param {Object} instance - Instancia Vue del componente a actualizar
 * @param {Object} newComponentDef - Nueva definición del componente
 * @returns {boolean} true si la actualización fue exitosa
 */
function updateInstanceInPlace(instance, newComponentDef) {
    if (!instance || !newComponentDef) return false;

    const oldDef = instance.type;
    if (!oldDef || typeof oldDef !== 'object') return false;

    // 1. Mutar la definición existente en-place.
    //    Object.assign copia propiedades enumerables; copiamos render/setup
    //    explícitamente porque pueden no ser enumerables en algunos builds.
    Object.assign(oldDef, newComponentDef);
    if (newComponentDef.render) oldDef.render = newComponentDef.render;
    if (newComponentDef.setup) oldDef.setup = newComponentDef.setup;
    if (newComponentDef.ssrRender) oldDef.ssrRender = newComponentDef.ssrRender;

    // 2. Actualizar instance.render directamente.
    //    Vue almacena la referencia a la render function en instance.render durante
    //    el mount (handleSetupResult), y es ESA la que llama en cada patch.
    //    Cambiar solo instance.type.render NO es suficiente — hay que actualizar
    //    también instance.render para que el próximo update use la nueva template.
    if (newComponentDef.render && typeof instance.render !== 'undefined') {
        instance.render = newComponentDef.render;
    }

    // 3. Limpiar caches internos de Vue para que re-evalúe props/emits/options.
    clearVueCaches(instance.appContext, oldDef);

    // 4. Forzar actualización de ESTA instancia directamente (no solo del padre).
    //    Incrementar versaComponentKey para triggear el :key del template.
    if (instance.ctx?._.setupState?.versaComponentKey !== undefined) {
        instance.ctx._.setupState.versaComponentKey++;
    }
    if (typeof instance.update === 'function') {
        instance.update();
        return true;
    }
    if (instance.proxy && typeof instance.proxy.$forceUpdate === 'function') {
        instance.proxy.$forceUpdate();
        return true;
    }

    return false;
}

/**
 * Intenta actualizar un componente en el camino del árbol.
 * Ahora usa mutación in-place de la definición + limpieza de caches Vue,
 * en lugar de reemplazar la referencia en el mapa de components del padre.
 *
 * @param {TreeNode[]} path - Camino de nodos desde el componente hasta la raíz
 * @param {Object} newComponent - Nuevo componente a usar
 * @param {string} componentName - Nombre del componente
 * @param {VueApp} App - Aplicación Vue
 * @returns {boolean} True si la actualización fue exitosa
 */
function tryUpdateComponentPath(path, newComponent, componentName, App) {
    if (!path || !newComponent || !componentName || !App) {
        console.error('❌ Parámetros inválidos para tryUpdateComponentPath');
        return false;
    }

    // path[0] es el nodo del propio componente a actualizar.
    // Intentar actualización directa en la instancia del componente.
    const targetNode = path[0];
    if (targetNode?.instancia) {
        const updated = updateInstanceInPlace(
            targetNode.instancia,
            newComponent,
        );
        if (updated) {
            // También forzar actualización del padre para que el vdom se reconcilie.
            const parentNode = path[1];
            if (parentNode?.instancia && !parentNode.isRoot) {
                tryForceUpdate(parentNode.instancia);
            }
            return true;
        }
    }

    // Fallback: recorrer hacia el padre si el nodo propio no es accesible.
    for (let i = 1; i < path.length; i++) {
        const parent = path[i];
        if (!parent) {
            continue;
        }

        if (parent.isRoot || parent.name === 'KeepAlive') {
            window.location.reload();
            return true;
        }

        if (!parent?.instancia) {
            console.error('❌ Nodo padre no válido en el camino:', parent);
            continue;
        }

        const componentsDefinition =
            parent.instancia?.type?.components || parent.instancia?.components;

        if (componentsDefinition && componentsDefinition[componentName]) {
            // Mutar la definición existente en el mapa del padre también,
            // para que nuevas instancias del componente creadas después se usen
            // con la definición actualizada.
            const existingDef = componentsDefinition[componentName];
            if (existingDef && typeof existingDef === 'object') {
                Object.assign(existingDef, newComponent);
                if (newComponent.render)
                    existingDef.render = newComponent.render;
                if (newComponent.setup) existingDef.setup = newComponent.setup;
                clearVueCaches(parent.instancia.appContext, existingDef);
            } else {
                componentsDefinition[componentName] = newComponent;
            }

            return (
                tryForceUpdate(parent.instancia) ||
                tryForceUpdate(parent.instancia.proxy)
            );
        }
    }

    return false;
}

/**
 * Devuelve todas las apps Vue 3 montadas en la página. Una página puede montar
 * varias (la de la página y otras chicas en la barra, un modal, etc.) y el
 * componente editado puede vivir en cualquiera de ellas.
 * @param {VueApp|null} App - App conocida (se incluye aunque no esté en el DOM)
 * @returns {VueApp[]} Apps con instancia raíz, sin repetir
 */
function getMountedVueApps(App) {
    const apps = new Set();
    if (App?._instance) apps.add(App);
    if (typeof document !== 'undefined') {
        // Vue marca cada contenedor montado con data-v-app y __vue_app__
        for (const el of document.querySelectorAll('[data-v-app]')) {
            if (el.__vue_app__?._instance) apps.add(el.__vue_app__);
        }
    }
    return [...apps];
}

/**
 * Decide cómo aplicar la actualización de un SFC según el runtime oficial de
 * Vue (`__VUE_HMR_RUNTIME__`):
 * - `'rerender'`: solo cambió template/estilos → conserva el estado del setup.
 * - `'reload'`: cambió el script o se fuerza por dependencia.
 * - `'full-reload'`: Vapor sin `__hmrId` (no hay forma de localizar instancias).
 * - `'legacy'`: VDOM sin runtime oficial/`__hmrId` → actualización in-place.
 * @param {Object} newDef - Nueva definición del componente
 * @param {Object} [previousDef] - Definición anterior registrada en dev
 * @param {boolean} [forceReload] - Fuerza `reload` (p. ej. dependencia editada)
 * @returns {'rerender'|'reload'|'full-reload'|'legacy'}
 */
export function decideHmrAction(newDef, previousDef, forceReload = false) {
    const hmrId = newDef?.__hmrId;
    const isTemplateOnly =
        !forceReload &&
        !!previousDef &&
        !!previousDef.__hmrScriptId &&
        previousDef.__hmrScriptId === newDef?.__hmrScriptId &&
        typeof newDef?.render === 'function';

    if (newDef?.__vapor) {
        if (!hmrId) return 'full-reload';
        return isTemplateOnly ? 'rerender' : 'reload';
    }
    if (hmrId && isTemplateOnly) return 'rerender';
    return 'legacy';
}

/**
 * Aplica la actualización usando el runtime HMR oficial de Vue.
 * @param {Object} newDef - Nueva definición del componente
 * @param {Object} [previousDef] - Definición anterior registrada en dev
 * @param {{ forceReload?: boolean, runtime?: any }} [options]
 * @returns {boolean|'full-reload'} true si aplicó, 'full-reload' si Vapor no puede, false si no aplica
 */
export function applyOfficialHmr(newDef, previousDef, options = {}) {
    const action = decideHmrAction(
        newDef,
        previousDef,
        options.forceReload === true,
    );
    if (action === 'legacy') return false;
    const runtime = options.runtime ?? globalThis.__VUE_HMR_RUNTIME__;
    if (action === 'full-reload') return 'full-reload';
    if (!runtime || typeof runtime[action] !== 'function') {
        return newDef?.__vapor ? 'full-reload' : false;
    }
    if (action === 'rerender') {
        runtime.rerender(newDef.__hmrId, newDef.render);
    } else {
        runtime.reload(newDef.__hmrId, newDef);
    }
    return true;
}

/**
 * Recarga un componente Vue con Hot Module Replacement
 * @param {VueApp|null} App - Aplicación Vue principal (si falta, se busca en la página)
 * @param {ComponentInfo} Component - Información del componente a recargar
 * @returns {Promise<boolean>} Promise que resuelve a true si la recarga fue exitosa
 */
export async function reloadComponent(App, Component) {
    try {
        const { normalizedPath: relativePath, nameFile: componentName } =
            Component;
        let apps = getMountedVueApps(App);
        if (apps.length === 0) {
            const vueInstance = await obtenerInstanciaVue();
            if (vueInstance) apps = [vueInstance];
        }

        if (!relativePath) {
            console.error('❌ No se proporcionó relativePath');
            return false;
        }

        const baseUrl = window.location.href;
        const newBaseUrl = new URL(baseUrl);
        const urlOrigin = `${newBaseUrl.origin}/${relativePath}`;
        const timestamp = Date.now();
        const moduleUrl = `${urlOrigin}?t=${timestamp}`;

        // Eliminar style tags del ciclo HMR anterior para este componente
        // para evitar acumulación de estilos duplicados en el documento.
        const componentName_clean = componentName.replace(
            /[^a-zA-Z0-9_-]/g,
            '',
        );
        document
            .querySelectorAll(
                `[data-versa-hmr-component="${componentName_clean}"]`,
            )
            .forEach(el => el.remove());

        // Definiciones anteriores registradas por el propio módulo compilado
        // (dev): permiten saber si el cambio fue solo de template/estilos.
        const previousDefs = new Map(globalThis.__VERSA_HMR_DEFS__ || []);

        const module = await import(moduleUrl);

        if (!module.default) {
            console.error('❌ El módulo importado no tiene export default');
            return false;
        }

        const newDef = module.default;
        const hmrId = newDef.__hmrId;
        const previousDef = hmrId ? previousDefs.get(hmrId) : undefined;

        // Runtime HMR oficial de Vue (__VUE_HMR_RUNTIME__):
        // - Vapor: registra las instancias al montar y actualiza todas las
        //   apps por `__hmrId` (rerender/reload).
        // - VDOM: `rerender` en ediciones solo de template/estilos; si cambió
        //   el script se mantiene la actualización in-place de abajo.
        if (newDef.__vapor || hmrId) {
            try {
                const applied = applyOfficialHmr(newDef, previousDef, {
                    forceReload: Component.forceReload === true,
                });
                if (applied === true) return true;
                if (applied === 'full-reload') {
                    console.warn(
                        '⚠️ Vapor HMR sin runtime oficial de Vue; recarga completa',
                    );
                    window.location.reload();
                    return true;
                }
            } catch (error) {
                if (newDef.__vapor) {
                    console.error(
                        '❌ Error en HMR Vapor, recargando página:',
                        error,
                    );
                    window.location.reload();
                    return false;
                }
                console.warn(
                    '⚠️ rerender oficial falló, usando actualización in-place:',
                    error,
                );
            }
        }

        if (apps.length === 0) {
            console.error('❌ No se pudo obtener la instancia de Vue');
            return false;
        }

        // Buscar el componente en TODAS las apps montadas, no solo en la primera
        /** @type {{node: TreeNode, app: VueApp}[]} */
        const targets = [];
        for (const app of apps) {
            const rootInstance = app?._instance;
            if (!rootInstance) {
                console.error(
                    '❌ La aplicación Vue no expone su instancia raíz',
                );
                continue;
            }
            const componentTree = buildComponentTree(rootInstance);
            if (!componentTree) {
                console.error(
                    '❌ No se pudo construir el árbol de componentes',
                );
                continue;
            }
            for (const node of findNodeByInstance(
                componentTree,
                componentName,
            )) {
                targets.push({ node, app });
            }
        }

        if (targets.length === 0) {
            console.warn(
                '⚠️ No se encontró el nodo objetivo para:',
                componentName,
            );

            return false;
        }

        console.log(
            `🔍 Se encontraron ${targets.length} instancias del componente ${componentName}`,
        );

        let successfulUpdates = 0; // Procesar TODAS las instancias encontradas
        for (const [i, { node, app }] of targets.entries()) {
            if (node) {
                const path = getPathToRoot(node);
                const updateResult = await tryUpdateComponentPath(
                    path,
                    module.default,
                    componentName,
                    app,
                );

                if (updateResult) {
                    successfulUpdates++;
                } else {
                    console.error(
                        `❌ No se pudo actualizar la instancia ${i + 1}`,
                    );
                }
            }
        }

        const hasSuccessfulUpdate = successfulUpdates > 0;
        console.log(
            `\n📊 Resultado final: ${successfulUpdates}/${targets.length} instancias actualizadas`,
        );

        return hasSuccessfulUpdate;
    } catch (error) {
        console.error('❌ Error en reloadComponent:', error);
        return false;
    }
}
