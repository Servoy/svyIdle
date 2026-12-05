import { TestBed } from '@angular/core/testing';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ServoyPublicService } from '@servoy/public';

import { SvyIdleService } from './svyidle.service';
import { SvyIdleModule } from './svyidle.module';

// ---------------------------------------------------------------------------
// SvyIdleService is the Angular port of jquery.idle: it starts an idle timer, resets it
// on user activity events on the document and calls onIdle / onActive, plus onHide /
// onShow on page visibility changes. Timers are driven with fake timers; activity is a
// plain DOM event dispatched on the document.
// ---------------------------------------------------------------------------

function setHidden(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
}

describe('SvyIdleService', () => {
    let service: SvyIdleService;
    let sendServiceChanges: ReturnType<typeof vi.fn>;
    // typed as the service's callback type, so the mocks can be passed to its api directly
    type Cb = ReturnType<typeof vi.fn<(...args: unknown[]) => void>>;
    let cb: { idle: Cb; active: Cb; hide: Cb; show: Cb };

    beforeEach(() => {
        vi.useFakeTimers();
        sendServiceChanges = vi.fn();
        TestBed.configureTestingModule({
            providers: [SvyIdleService, { provide: ServoyPublicService, useValue: { sendServiceChanges } }]
        });
        service = TestBed.inject(SvyIdleService);
        cb = { idle: vi.fn<(...args: unknown[]) => void>(), active: vi.fn<(...args: unknown[]) => void>(), hide: vi.fn<(...args: unknown[]) => void>(), show: vi.fn<(...args: unknown[]) => void>() };
    });

    afterEach(() => {
        service.ngOnDestroy();
        delete (document as any).hidden;
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    const start = (overrides: Partial<{ events: string; idle: number; keepTracking: boolean; startAtIdle: boolean; recurIdleCall: boolean }> = {}) => {
        const o = { events: 'mousemove keydown', idle: 1000, keepTracking: true, startAtIdle: false, recurIdleCall: false, ...overrides };
        service.onIdle(cb.idle, cb.active, cb.hide, cb.show, o.events, o.idle, o.keepTracking, o.startAtIdle, o.recurIdleCall);
    };

    describe('onIdle', () => {
        it('applies the defaults for missing arguments and persists them in the model', () => {
            service.onIdle(cb.idle, cb.active, cb.hide, cb.show, null as any, null as any, null as any, null as any, null as any);
            expect(service.events).toBe('mousemove keydown mousedown touchstart');
            expect(service.idle).toBe(60000);
            expect(service.keepTracking).toBe(true);
            expect(service.startAtIdle).toBe(false);
            expect(service.recurIdleCall).toBe(false);

            const props = sendServiceChanges.mock.calls.map(c => c[1]);
            expect(props).toEqual(['internalOnIdle', 'internalOnActive', 'internalOnHide', 'internalOnShow',
                'internalEvents', 'internalIdle', 'internalKeepTracking', 'internalStartAtIdle', 'internalRecurIdleCall']);
            expect(sendServiceChanges.mock.calls.every(c => c[0] === 'svyIdle')).toBe(true);
            expect(sendServiceChanges).toHaveBeenCalledWith('svyIdle', 'internalIdle', 60000);
        });

        it.each(['', ' '])('uses the default events for %j', events => {
            start({ events });
            expect(service.events).toBe('mousemove keydown mousedown touchstart');
        });
    });

    describe('idle tracking', () => {
        it('calls onIdle after the idle time without activity', () => {
            start();
            vi.advanceTimersByTime(999);
            expect(cb.idle).not.toHaveBeenCalled();
            vi.advanceTimersByTime(1);
            expect(cb.idle).toHaveBeenCalledTimes(1);
            expect(service.isIdle).toBe(true);
        });

        it('activity restarts the timer', () => {
            start();
            vi.advanceTimersByTime(800);
            document.dispatchEvent(new Event('keydown'));
            vi.advanceTimersByTime(800);
            expect(cb.idle).not.toHaveBeenCalled();
            vi.advanceTimersByTime(200);
            expect(cb.idle).toHaveBeenCalledTimes(1);
        });

        it('activity after being idle calls onActive and tracks again', () => {
            start();
            vi.advanceTimersByTime(1000);
            document.dispatchEvent(new Event('mousemove'));
            expect(cb.active).toHaveBeenCalledTimes(1);
            expect(service.isIdle).toBe(false);

            vi.advanceTimersByTime(1000);
            expect(cb.idle).toHaveBeenCalledTimes(2);
        });

        it('only listens to the configured events', () => {
            start({ events: 'keydown' });
            vi.advanceTimersByTime(800);
            document.dispatchEvent(new Event('mousemove'));
            vi.advanceTimersByTime(200);
            expect(cb.idle).toHaveBeenCalledTimes(1);
        });

        it('without keepTracking stops after the first idle/active round', () => {
            start({ keepTracking: false });
            vi.advanceTimersByTime(1000);
            document.dispatchEvent(new Event('keydown'));
            expect(cb.active).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(5000);
            expect(cb.idle).toHaveBeenCalledTimes(1);
        });

        it('recurIdleCall keeps calling onIdle while idle', () => {
            start({ recurIdleCall: true });
            vi.advanceTimersByTime(3000);
            expect(cb.idle).toHaveBeenCalledTimes(3);
        });

        it('startAtIdle starts in the idle state, so the first activity is onActive', () => {
            start({ startAtIdle: true });
            expect(service.isIdle).toBe(true);
            document.dispatchEvent(new Event('keydown'));
            expect(cb.active).toHaveBeenCalledTimes(1);
        });

        it('calling onIdle again replaces the previous setup', () => {
            start({ events: 'keydown', idle: 1000 });
            const first = cb.idle;
            cb.idle = vi.fn<(...args: unknown[]) => void>();
            start({ events: 'mousedown', idle: 500 });

            vi.advanceTimersByTime(400);
            document.dispatchEvent(new Event('keydown'));
            vi.advanceTimersByTime(100);
            expect(cb.idle).toHaveBeenCalledTimes(1);
            vi.advanceTimersByTime(2000);
            expect(first).not.toHaveBeenCalled();
        });

        it('a missing callback is ignored', () => {
            service.onIdle(undefined as any, undefined as any, undefined as any, undefined as any, 'keydown', 100, true, false, false);
            vi.advanceTimersByTime(100);
            expect(() => document.dispatchEvent(new Event('keydown'))).not.toThrow();
        });
    });

    describe('page visibility', () => {
        it('calls onHide and onShow once per change', () => {
            start();
            setHidden(true);
            setHidden(true);
            expect(cb.hide).toHaveBeenCalledTimes(1);
            setHidden(false);
            setHidden(false);
            expect(cb.show).toHaveBeenCalledTimes(1);
        });

        it('does not listen to visibility without onHide and onShow', () => {
            service.onIdle(cb.idle, cb.active, undefined as any, undefined as any, 'keydown', 1000, true, false, false);
            expect(service.visibilityChangeCallback).toBeUndefined();
        });
    });

    describe('restore after a browser refresh', () => {
        it('sets up tracking from the internal model properties', () => {
            service.internalEvents = 'keydown';
            service.internalIdle = 500;
            service.internalKeepTracking = true;
            service.internalStartAtIdle = false;
            service.internalRecurIdleCall = false;
            service.internalOnIdle = cb.idle;
            service.internalOnActive = cb.active;
            service.internalOnHide = cb.hide;
            service.internalOnShow = cb.show;

            expect(service.internalOnIdle).toBe(cb.idle);
            expect(service.internalOnActive).toBe(cb.active);
            expect(service.internalOnHide).toBe(cb.hide);
            expect(service.internalOnShow).toBe(cb.show);
            expect(service.internalEvents).toBe('keydown');
            expect(service.internalIdle).toBe(500);
            expect(service.internalKeepTracking).toBe(true);
            expect(service.internalStartAtIdle).toBe(false);
            expect(service.internalRecurIdleCall).toBe(false);

            // the setup runs once, after all model properties are applied
            vi.advanceTimersByTime(0);
            vi.advanceTimersByTime(500);
            expect(cb.idle).toHaveBeenCalledTimes(1);
            setHidden(true);
            expect(cb.hide).toHaveBeenCalledTimes(1);
        });

        it('does not restore when onIdle was already called', () => {
            start({ idle: 1000 });
            const setup = vi.spyOn(service as any, 'onIdleSetup');
            service.internalOnIdle = cb.idle;
            vi.advanceTimersByTime(0);
            expect(setup).not.toHaveBeenCalled();
        });

        it('does not restore when onIdle is called before the restore runs', () => {
            service.internalEvents = 'keydown';
            service.internalIdle = 1000;
            service.internalOnIdle = cb.idle;
            start({ events: 'keydown', idle: 1000 });
            const setup = vi.spyOn(service as any, 'onIdleSetup');
            vi.advanceTimersByTime(0);
            expect(setup).not.toHaveBeenCalled();
        });
    });

    it('ngOnDestroy removes the listeners and the timer', () => {
        start();
        service.ngOnDestroy();
        document.dispatchEvent(new Event('keydown'));
        setHidden(true);
        vi.advanceTimersByTime(5000);
        expect(cb.idle).not.toHaveBeenCalled();
        expect(cb.hide).not.toHaveBeenCalled();
    });
});

describe('SvyIdleModule', () => {
    it('provides the SvyIdleService', () => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({ imports: [SvyIdleModule], providers: [{ provide: ServoyPublicService, useValue: {} }] });
        expect(TestBed.inject(SvyIdleService)).toBeInstanceOf(SvyIdleService);
    });
});
