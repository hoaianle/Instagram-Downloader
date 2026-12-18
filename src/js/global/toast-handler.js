// Runs in Instagram's MAIN world so it can call Instagram's internal toast modules.
(() => {
    const REQUEST_EVENT = 'igdShowNativeToast';
    const RESULT_EVENT = 'igdShowNativeToastResult';
    const ACTION_EVENT = 'igdNativeToastAction';

    function getModule(name) {
        try {
            const requireFn = window.require ?? globalThis.require;
            if (typeof requireFn === 'function') return requireFn(name) ?? null;
        } catch (error) {
            // Module names can change between Instagram builds.
            console.log(error);
        }
        return null;
    }

    function unwrapDefault(module) {
        return module?.default ?? module;
    }

    function showIGDSToast({ text, duration }) {
        const module = getModule('IGDSPrivateToasterContext');
        const context = module?.IGDSPrivateToasterContext ?? unwrapDefault(module)?.IGDSPrivateToasterContext;
        if (!context) return false;
        const toaster = context._currentValue ?? context._currentValue2;
        if (!toaster || typeof toaster.add !== 'function') return false;
        try {
            const key = toaster.add({ message: text, target: 'bottom' }, { duration });
            return typeof key === 'string' && key.length > 0;
        } catch (error) {
            console.log(error);
            return false;
        }
    }

    function showPolarisToast({ text, duration, actionText, requestId }) {
        const actions = getModule('PolarisToastActions');
        const dispatcher = unwrapDefault(getModule('PolarisSentryFeedbackDispatcher'));
        let store = null;
        try {
            store = dispatcher?.getInstance?.()?.store ?? null;
        } catch (error) {
            console.log(error);
            return false;
        }
        if (!actions?.showToast || !actions?.dismissToast || typeof store?.dispatch !== 'function') return false;

        const toast = { text };
        if (actionText) {
            toast.actionText = actionText;
            toast.actionHandler = () => {
                window.dispatchEvent(new CustomEvent(ACTION_EVENT, { detail: { requestId } }));
            };
        }
        try {
            store.dispatch(actions.showToast(toast));
        } catch (error) {
            console.log(error);
            return false;
        }

        const ms = Number(duration);
        if (Number.isFinite(ms) && ms >= 0) {
            setTimeout(() => {
                try {
                    const currentToast = store.getState?.()?.toasts?.toast;
                    const isSameToast =
                        currentToast === toast ||
                        (toast.actionHandler && currentToast?.actionHandler === toast.actionHandler) ||
                        (!toast.actionHandler && currentToast?.text === text);
                    if (isSameToast) store.dispatch(actions.dismissToast());
                } catch (error) {
                    console.log(error);
                }
            }, ms);
        }
        return true;
    }

    window.addEventListener(REQUEST_EVENT, (event) => {
        const detail = event.detail;
        if (!detail || typeof detail.requestId !== 'string' || typeof detail.text !== 'string') return;
        const options = {
            text: detail.text,
            duration: detail.duration,
            actionText: detail.actionText,
            requestId: detail.requestId,
        };
        const handled = options.actionText
            ? showPolarisToast(options) || showIGDSToast(options)
            : showIGDSToast(options) || showPolarisToast(options);
        window.dispatchEvent(new CustomEvent(RESULT_EVENT, { detail: { requestId: detail.requestId, handled } }));
    });
})();
