// Slow snow behind the page while a timer runs. Purely decorative.
// Depth: far flakes are small, faint and slow; near ones are large, blurred and faster.
// Motion is CSS only (style.css, .focus-snow__flake), so nothing runs on the main thread.
import { ContextRequestEvent } from '../utils/Context.js';
import { effect } from '../utils/Signal.js';

const LAYERS = [
    { count: 26, size: [2, 4], blur: 1, opacity: [0.2, 0.4], seconds: [70, 100] },
    { count: 14, size: [4, 7], blur: 0.5, opacity: [0.4, 0.65], seconds: [45, 65] },
    { count: 7, size: [16, 34], blur: 7, opacity: [0.14, 0.26], seconds: [28, 40] }
];

const between = ([min, max]) => min + Math.random() * (max - min);

const createFlake = ({ size, blur, opacity, seconds }) => {
    const flake = document.createElement('span');
    const fall = between(seconds);
    flake.className = 'focus-snow__flake';
    const props = {
        '--x': `${between([-5, 100])}%`,
        '--size': `${between(size)}px`,
        '--blur': `${blur}px`,
        '--opacity': between(opacity),
        '--sway': `${between([10, 45])}px`,
        '--fall-time': `${fall}s`,
        '--sway-time': `${between([7, 15])}s`,
        // Negative: starts part-way down, so snow already fills the page
        '--delay': `${-Math.random() * fall}s`
    };
    for (const [name, value] of Object.entries(props)) flake.style.setProperty(name, value);
    return flake;
};

const createFlakes = () => LAYERS.flatMap(layer => Array.from({ length: layer.count }, () => createFlake(layer)));

class FocusSnow extends HTMLElement {
    #unsubscribe = [];

    connectedCallback() {
        this.setAttribute('aria-hidden', 'true');
        this.dispatchEvent(new ContextRequestEvent('state', ({ newEntry, settings }, unsubscribe) => {
            this.#unsubscribe = [
                effect(() => this.render(newEntry.value, settings.value), newEntry, settings),
                unsubscribe
            ];
        }, true));
    }

    disconnectedCallback() {
        for (const unsubscribe of this.#unsubscribe) unsubscribe?.();
        this.#unsubscribe = [];
    }

    render(entry, settings) {
        const active = !!entry?.start && !entry.end && settings?.snowEffect !== false;
        if (active && !this.children.length) this.append(...createFlakes());
        this.toggleAttribute('data-active', active);
    }
}

window.customElements.define('focus-snow', FocusSnow);
