import { describe, expect, it, vi } from 'vitest';

import { applyOfficialHmr, decideHmrAction } from '../src/hrm/VueHRM.js';

describe('HMR oficial de Vue (__VUE_HMR_RUNTIME__)', () => {
    const render = () => {};

    it('Vapor: edición solo de template/estilos usa rerender', () => {
        const prev = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's1',
            render,
        };
        const next = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's1',
            render: () => {},
        };
        expect(decideHmrAction(next, prev)).toBe('rerender');
        const runtime = { rerender: vi.fn(), reload: vi.fn() };
        expect(applyOfficialHmr(next, prev, { runtime })).toBe(true);
        expect(runtime.rerender).toHaveBeenCalledWith('abc', next.render);
        expect(runtime.reload).not.toHaveBeenCalled();
    });

    it('Vapor: cambio de script o forceReload usa reload', () => {
        const prev = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's1',
            render,
        };
        const next = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's2',
            render: () => {},
        };
        expect(decideHmrAction(next, prev)).toBe('reload');
        expect(decideHmrAction(next, prev, true)).toBe('reload');

        const runtime = { rerender: vi.fn(), reload: vi.fn() };
        expect(applyOfficialHmr(next, prev, { runtime })).toBe(true);
        expect(runtime.reload).toHaveBeenCalledWith('abc', next);
        expect(runtime.rerender).not.toHaveBeenCalled();
    });

    it('Vapor: forceReload usa reload aunque el script no haya cambiado', () => {
        const prev = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's1',
            render,
        };
        const next = {
            __vapor: true,
            __hmrId: 'abc',
            __hmrScriptId: 's1',
            render: () => {},
        };
        expect(decideHmrAction(next, prev, true)).toBe('reload');
    });

    it('Vapor sin runtime oficial pide recarga completa', () => {
        const next = { __vapor: true, __hmrId: 'abc', render };
        expect(applyOfficialHmr(next, undefined, {})).toBe('full-reload');
        expect(applyOfficialHmr({ __vapor: true }, undefined, {})).toBe(
            'full-reload',
        );
    });

    it('VDOM: template-only usa rerender oficial; script usa legacy', () => {
        const prev = {
            __hmrId: 'def',
            __hmrScriptId: 's1',
            render,
        };
        const nextTemplate = {
            __hmrId: 'def',
            __hmrScriptId: 's1',
            render: () => {},
        };
        const nextScript = {
            __hmrId: 'def',
            __hmrScriptId: 's2',
            render: () => {},
        };
        expect(decideHmrAction(nextTemplate, prev)).toBe('rerender');
        expect(decideHmrAction(nextScript, prev)).toBe('legacy');

        const runtime = { rerender: vi.fn(), reload: vi.fn() };
        expect(applyOfficialHmr(nextTemplate, prev, { runtime })).toBe(true);
        expect(runtime.rerender).toHaveBeenCalledWith(
            'def',
            nextTemplate.render,
        );
        // Sin runtime oficial de Vue se cae al camino in-place existente
        expect(applyOfficialHmr(nextTemplate, prev, { runtime: null })).toBe(
            false,
        );
    });
});
