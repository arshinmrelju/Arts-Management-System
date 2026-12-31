/**
 * Custom Select Component
 * Replaces native <select> with a custom, styleable dropdown
 * while maintaining the native select as the source of truth.
 */

let customSelectCounter = 0;

class CustomSelect {
    constructor(nativeSelect) {
        this.nativeSelect = nativeSelect;
        this.container = null;
        this.trigger = null;
        this.optionsList = null;
        this.isOpen = false;
        this.activeIndex = -1;
        this.listId = `custom-options-${nativeSelect.id || `select-${++customSelectCounter}`}`;
        this.typeBuffer = '';
        this.typeTimer = null;

        this.init();
    }

    init() {
        // Create custom structure
        this.createStructure();

        // Hide native select
        this.nativeSelect.style.display = 'none';

        // Initial render
        this.renderOptions();
        this.updateTriggerText();

        // Event Listeners
        this.attachEvents();

        // Watch for changes in native select (options added/removed dynamically)
        this.observer = new MutationObserver(() => {
            this.renderOptions();
            this.updateTriggerText();
        });

        this.observer.observe(this.nativeSelect, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['selected', 'disabled']
        });
    }

    createStructure() {
        // Container
        this.container = document.createElement('div');
        this.container.classList.add('custom-select-container');

        // Trigger (The box you click)
        this.trigger = document.createElement('div');
        this.trigger.classList.add('custom-select-trigger');
        this.trigger.setAttribute('role', 'combobox');
        this.trigger.setAttribute('tabindex', '0');
        this.trigger.setAttribute('aria-haspopup', 'listbox');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.trigger.setAttribute('aria-controls', this.listId);
        const label = this.nativeSelect.id
            ? document.querySelector(`label[for="${this.nativeSelect.id}"]`)
            : null;
        if (label) {
            if (!label.id) label.id = `${this.listId}-label`;
            this.trigger.setAttribute('aria-labelledby', label.id);
        } else if (this.nativeSelect.getAttribute('aria-label')) {
            this.trigger.setAttribute('aria-label', this.nativeSelect.getAttribute('aria-label'));
        }
        this.trigger.innerHTML = `
            <span class="custom-select-text"></span>
            <i class="fas fa-chevron-down custom-select-arrow" aria-hidden="true"></i>
        `;

        // Options List (The dropdown menu)
        this.optionsList = document.createElement('div');
        this.optionsList.classList.add('custom-options');
        this.optionsList.id = this.listId;
        this.optionsList.setAttribute('role', 'listbox');

        // Insert after native select
        this.nativeSelect.parentNode.insertBefore(this.container, this.nativeSelect.nextSibling);
        this.container.appendChild(this.trigger);
        this.container.appendChild(this.optionsList);
    }

    getOptions() {
        return Array.from(this.optionsList.querySelectorAll('.custom-option'));
    }

    renderOptions() {
        this.optionsList.innerHTML = '';
        const options = Array.from(this.nativeSelect.options);

        if (options.length === 0) {
            this.trigger.classList.add('disabled');
            this.trigger.setAttribute('tabindex', '-1');
            return;
        }

        // Check if native select is disabled
        if (this.nativeSelect.disabled) {
            this.trigger.classList.add('disabled');
            this.trigger.setAttribute('tabindex', '-1');
            this.container.classList.add('disabled');
        } else {
            this.trigger.classList.remove('disabled');
            this.trigger.setAttribute('tabindex', '0');
            this.container.classList.remove('disabled');
        }

        options.forEach((option, idx) => {
            if (option.disabled && option.value === "") return; // Skip placeholder if needed, or style it differently

            const customOption = document.createElement('div');
            customOption.classList.add('custom-option');
            customOption.id = `${this.listId}-opt-${idx}`;
            customOption.setAttribute('role', 'option');
            customOption.setAttribute('aria-selected', option.selected ? 'true' : 'false');
            customOption.textContent = option.textContent;
            customOption.dataset.value = option.value;

            if (option.selected) {
                customOption.classList.add('selected');
            }

            if (option.disabled) {
                customOption.classList.add('disabled');
                customOption.setAttribute('aria-disabled', 'true');
            }

            customOption.addEventListener('click', (e) => {
                e.stopPropagation();
                if (option.disabled) return;

                this.selectOption(option.value);
                this.close(true);
            });

            this.optionsList.appendChild(customOption);
        });

        if (this.isOpen) this.highlightSelectedOrFirst();
    }

    updateTriggerText() {
        const selectedOption = this.nativeSelect.options[this.nativeSelect.selectedIndex];
        const textSpan = this.trigger.querySelector('.custom-select-text');

        if (selectedOption) {
            textSpan.textContent = selectedOption.textContent || 'Select an option';
            if (selectedOption.value === "") {
                textSpan.classList.add('placeholder');
            } else {
                textSpan.classList.remove('placeholder');
                this.container.classList.add('has-value');
            }
        }
    }

    selectOption(value) {
        this.nativeSelect.value = value;
        // Dispatch change event so other scripts know it changed
        this.nativeSelect.dispatchEvent(new Event('change'));
        this.updateTriggerText();

        // Update visual selection
        const options = this.getOptions();
        options.forEach(opt => {
            const isSelected = opt.dataset.value === value;
            opt.classList.toggle('selected', isSelected);
            opt.setAttribute('aria-selected', isSelected ? 'true' : 'false');
        });

        // Trigger float label effect if present in CSS
        this.container.classList.add('has-value');
    }

    clearHighlight() {
        this.getOptions().forEach(opt => opt.classList.remove('keyboard-focused'));
        this.trigger.removeAttribute('aria-activedescendant');
        this.activeIndex = -1;
    }

    setActive(index) {
        const options = this.getOptions();
        if (!options.length) return;

        // Skip disabled options while navigating.
        let next = ((index % options.length) + options.length) % options.length;
        let attempts = 0;
        while (options[next].classList.contains('disabled') && attempts < options.length) {
            next = (next + 1) % options.length;
            attempts++;
        }
        if (options[next].classList.contains('disabled')) return;

        this.activeIndex = next;
        options.forEach((opt, idx) => {
            opt.classList.toggle('keyboard-focused', idx === next);
        });
        this.trigger.setAttribute('aria-activedescendant', options[next].id);
        options[next].scrollIntoView({ block: 'nearest' });
    }

    highlightSelectedOrFirst() {
        const options = this.getOptions();
        if (!options.length) return;
        let idx = options.findIndex(opt => opt.classList.contains('selected'));
        if (idx < 0) idx = options.findIndex(opt => !opt.classList.contains('disabled'));
        if (idx >= 0) this.setActive(idx);
    }

    open() {
        if (this.container.classList.contains('disabled')) return;

        // Close all other selects first
        document.querySelectorAll('.custom-select-container').forEach(el => el.classList.remove('open'));
        document.querySelectorAll('.custom-select-trigger').forEach(el => el.setAttribute('aria-expanded', 'false'));

        this.container.classList.add('open');
        this.trigger.setAttribute('aria-expanded', 'true');
        this.isOpen = true;
        this.highlightSelectedOrFirst();
    }

    close(refocus = false) {
        this.container.classList.remove('open');
        this.trigger.setAttribute('aria-expanded', 'false');
        this.isOpen = false;
        this.clearHighlight();
        if (refocus) this.trigger.focus();
    }

    toggle() {
        if (this.isOpen) this.close();
        else this.open();
    }

    attachEvents() {
        this.trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggle();
        });

        this.trigger.addEventListener('keydown', (e) => {
            const key = e.key;

            if (key === 'Enter' || key === ' ' || key === 'Spacebar') {
                e.preventDefault();
                if (!this.isOpen) {
                    this.open();
                } else {
                    const options = this.getOptions();
                    const active = options[this.activeIndex];
                    if (active && !active.classList.contains('disabled')) {
                        this.selectOption(active.dataset.value);
                        this.close(true);
                    } else {
                        this.close();
                    }
                }
                return;
            }
            if (key === 'ArrowDown') {
                e.preventDefault();
                if (!this.isOpen) {
                    this.open();
                } else {
                    this.setActive(this.activeIndex + 1);
                }
                return;
            }
            if (key === 'ArrowUp') {
                e.preventDefault();
                if (!this.isOpen) {
                    this.open();
                    const options = this.getOptions();
                    let idx = options.length - 1;
                    while (idx > 0 && options[idx].classList.contains('disabled')) idx--;
                    this.setActive(idx);
                } else {
                    this.setActive(this.activeIndex - 1);
                }
                return;
            }
            if (key === 'Home' && this.isOpen) {
                e.preventDefault();
                this.setActive(0);
                return;
            }
            if (key === 'End' && this.isOpen) {
                e.preventDefault();
                this.setActive(this.getOptions().length - 1);
                return;
            }
            if (key === 'Escape' && this.isOpen) {
                e.preventDefault();
                e.stopPropagation();
                this.close(true);
                return;
            }
            if (key === 'Tab' && this.isOpen) {
                this.close();
                return;
            }
            if (this.isOpen && key.length === 1 && /[a-z0-9]/i.test(key)) {
                this.typeBuffer += key.toLowerCase();
                clearTimeout(this.typeTimer);
                this.typeTimer = setTimeout(() => { this.typeBuffer = ''; }, 600);
                const options = this.getOptions();
                const matchIdx = options.findIndex(opt =>
                    !opt.classList.contains('disabled') &&
                    opt.textContent.trim().toLowerCase().startsWith(this.typeBuffer)
                );
                if (matchIdx >= 0) this.setActive(matchIdx);
            }
        });

        // Keep focus on the trigger while clicking options so keyboard navigation stays reliable.
        this.optionsList.addEventListener('mousedown', (e) => e.preventDefault());

        // Close when clicking outside
        document.addEventListener('click', (e) => {
            if (!this.container.contains(e.target)) {
                this.close();
            }
        });

        // Listen for external changes to the native select (e.g. from JS)
        this.nativeSelect.addEventListener('change', () => {
            this.updateTriggerText();
            this.renderOptions(); // Re-render to update 'selected' class
        });
    }
}

export function initCustomSelects() {
    const selects = document.querySelectorAll('select');
    selects.forEach(select => {
        // Avoid double initialization
        if (select.nextSibling && select.nextSibling.classList && select.nextSibling.classList.contains('custom-select-container')) {
            return;
        }
        new CustomSelect(select);
    });
}
