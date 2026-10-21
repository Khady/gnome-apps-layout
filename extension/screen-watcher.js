/**
 * Calls `onChanged` once the screens have stopped changing for `delayMs`, if
 * the set of screens differs from the last settled one at any point in
 * between. Unplugging and quickly replugging still counts as a change, but a
 * monitor change that leaves the same screens, such as resuming from suspend,
 * does not.
 */
export class ScreenChangeWatcher {
    constructor({ getKey, onChanged, delayMs, setTimer, clearTimer }) {
        this._getKey = getKey;
        this._onChanged = onChanged;
        this._delayMs = delayMs;
        this._setTimer = setTimer;
        this._clearTimer = clearTimer;
        this._settledKey = getKey();
        this._changed = false;
        this._timer = null;
    }

    /** Call on every monitor change. */
    notify() {
        if (this._getKey() !== this._settledKey) {
            this._changed = true;
        }

        this.destroy();
        this._timer = this._setTimer(() => this._settle(), this._delayMs);
    }

    destroy() {
        if (this._timer !== null) {
            this._clearTimer(this._timer);
            this._timer = null;
        }
    }

    _settle() {
        this._timer = null;
        if (!this._changed) {
            return;
        }

        this._changed = false;
        this._settledKey = this._getKey();
        this._onChanged();
    }
}
