import { ContextRequestEvent } from './utils/Context.js';
import { effect } from './utils/Signal.js';
import emitEvent from './utils/emitEvent.js';

// Footer line showing the outcome of the last todo.txt/done.txt sync, so users can see
// why their task/project lists did or didn't change. Hidden until a file is linked.
const template = document.createElement('template');
template.innerHTML = /*html*/ `
<details class="popup-menu file-sync-status">
  <summary data-summary aria-live="polite"></summary>
  <div class="popup-menu__body stack" style="--gap: 0.4em">
    <p data-detail class="margin-0"></p>
    <button type="button" name="grantAccess" hidden>Allow access</button>
    <section data-warnings hidden>
      <p class="margin-0"><strong>Check these lines</strong></p>
      <ul class="stack" style="--gap: 0.25em"></ul>
    </section>
    <button type="button" name="syncNow">Sync now</button>
  </div>
</details>`;

const FILE_NAMES = { todoFile: 'todo.txt', doneFile: 'done.txt' };
const time = (date) => date ? new Date(date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function describeSync({ state, at, added = 0, updated = 0, removed = 0, needsAccess = [], warnings = [], error } = {}) {
    const files = needsAccess.map(key => FILE_NAMES[key] || key).join(' and ');
    const counts = [added && `${added} added`, updated && `${updated} updated`, removed && `${removed} removed`].filter(Boolean);
    switch (state) {
        case 'syncing': return { summary: 'Syncing…', detail: 'Reading linked files…' };
        case 'needs-access': return {
            summary: 'Sync paused: access needed',
            detail: `The browser no longer has permission to read ${files}, so edits to it aren't picked up. Allow access to resume syncing.`
        };
        case 'error': return { summary: 'Sync failed', detail: `Sync failed at ${time(at)}: ${error}` };
        case 'ok': return {
            summary: warnings.length ? `Synced ${time(at)}, ${plural(warnings.length, 'warning')}` : `Synced ${time(at)}`,
            detail: counts.length ? `Last sync: ${counts.join(', ')}.` : 'Last sync: no changes found in the files.'
        };
        default: return { summary: '', detail: '' };
    }
}

customElements.define('file-sync-status', class extends HTMLElement {
    #unsubscribe;

    connectedCallback() {
        if (!this.firstElementChild) this.append(template.content.cloneNode(true));
        this.hidden = true;
        this.querySelector('[name="grantAccess"]').addEventListener('click', () => emitEvent(this, 'grantFileAccess'));
        this.querySelector('[name="syncNow"]').addEventListener('click', () => emitEvent(this, 'syncFiles'));

        this.dispatchEvent(new ContextRequestEvent('state', (state, unsubscribe) => {
            this.#unsubscribe?.();
            const status = state.fileSyncStatus;
            const stop = effect(() => this.#render(status.value), status);
            this.#unsubscribe = () => { stop?.(); unsubscribe?.(); };
        }, true));
    }

    disconnectedCallback() {
        this.#unsubscribe?.();
    }

    #render(status = {}) {
        const { summary, detail } = describeSync(status);
        this.hidden = !summary;
        this.dataset.state = status.state || '';
        const warnings = status.warnings || [];
        this.toggleAttribute('data-attention', ['needs-access', 'error'].includes(status.state) || warnings.length > 0);
        this.querySelector('[data-summary]').textContent = summary;
        this.querySelector('[data-detail]').textContent = detail;
        this.querySelector('[name="grantAccess"]').hidden = status.state !== 'needs-access';
        const section = this.querySelector('[data-warnings]');
        section.hidden = !warnings.length;
        section.querySelector('ul').replaceChildren(...warnings.map(({ description, reason }) => {
            const li = document.createElement('li');
            const strong = document.createElement('strong');
            strong.textContent = description;
            li.append(strong, `: ${reason}`);
            return li;
        }));
    }
});
