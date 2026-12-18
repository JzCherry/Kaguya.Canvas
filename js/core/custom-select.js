

window.initAllCustomSelects = function initAllCustomSelects() {
    const selects = document.querySelectorAll('#settings-modal select.form-control');
    selects.forEach(select => {
        window.createCustomSelect(select);
    });
};

window.createCustomSelect = function createCustomSelect(select) {
    if (!select) return;

    let container = document.getElementById(`custom-select-for-${select.id}`);
    if (container) {
        window.syncCustomSelect(select);
        return;
    }

    container = document.createElement('div');
    container.className = 'custom-select-container';
    container.id = `custom-select-for-${select.id}`;

    if (select.style.maxWidth) {
        container.style.maxWidth = select.style.maxWidth;
    }

    const trigger = document.createElement('div');
    trigger.className = 'custom-select-trigger';

    const textSpan = document.createElement('span');
    textSpan.className = 'custom-select-text';

    const arrow = document.createElement('div');
    arrow.className = 'custom-select-arrow';
    arrow.innerHTML = `<svg viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"></polyline></svg>`;

    trigger.appendChild(textSpan);
    trigger.appendChild(arrow);

    const dropdown = document.createElement('div');
    dropdown.className = 'custom-select-dropdown';

    container.appendChild(trigger);
    container.appendChild(dropdown);

    select.style.display = 'none';
    select.parentNode.insertBefore(container, select.nextSibling);

    trigger.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = container.classList.contains('open');

        document.querySelectorAll('.custom-select-container').forEach(c => {
            c.classList.remove('open');
            c.classList.remove('dropup');
            const card = c.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            const d = c.querySelector('.custom-select-dropdown');
            if (d) d.style.display = 'none';
        });

        if (!isOpen) {
            container.classList.add('open');
            const card = container.closest('.settings-group-card');
            if (card) card.classList.add('has-open-select');


            const rect = trigger.getBoundingClientRect();
            const spaceBelow = window.innerHeight - rect.bottom;
            const spaceAbove = rect.top;
            const isDropup = spaceBelow < 180 && spaceAbove > spaceBelow;
            container.classList.toggle('dropup', isDropup);

            dropdown.style.display = 'block';

            const activeItem = dropdown.querySelector('.custom-select-item.active');
            if (activeItem) {
                activeItem.scrollIntoView({ block: 'nearest' });
            }
        }
    });



    if (!window.__customSelectOutsideCloseBound) {
        window.__customSelectOutsideCloseBound = true;
        document.addEventListener('click', (e) => {
            document.querySelectorAll('.custom-select-container.open').forEach(c => {
                if (c.contains(e.target)) return;
                c.classList.remove('open');
                c.classList.remove('dropup');
                const card = c.closest('.settings-group-card');
                if (card) card.classList.remove('has-open-select');
                const d = c.querySelector('.custom-select-dropdown');
                if (d) d.style.display = 'none';
            });
        });
    }

    window.syncCustomSelect(select);
};

window.syncCustomSelect = function syncCustomSelect(select) {
    if (!select) return;
    const container = document.getElementById(`custom-select-for-${select.id}`);
    if (!container) return;

    const textSpan = container.querySelector('.custom-select-text');
    const dropdown = container.querySelector('.custom-select-dropdown');
    if (!textSpan || !dropdown) return;

    dropdown.innerHTML = '';
    const options = Array.from(select.options);

    options.forEach(opt => {
        const item = document.createElement('div');
        item.className = 'custom-select-item';
        item.textContent = opt.textContent;
        item.setAttribute('data-value', opt.value);

        if (opt.value === select.value) {
            item.classList.add('active');
            textSpan.textContent = opt.textContent;
        }

        item.addEventListener('click', (e) => {
            e.stopPropagation();

            const oldVal = select.value;
            select.value = opt.value;

            dropdown.querySelectorAll('.custom-select-item').forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            textSpan.textContent = opt.textContent;

            container.classList.remove('open');
            container.classList.remove('dropup');
            const card = container.closest('.settings-group-card');
            if (card) card.classList.remove('has-open-select');
            dropdown.style.display = 'none';

            if (oldVal !== opt.value) {
                select.dispatchEvent(new Event('change', { bubbles: true }));
                select.dispatchEvent(new Event('input', { bubbles: true }));
            }
        });

        dropdown.appendChild(item);
    });

    const activeItem = dropdown.querySelector('.custom-select-item.active');
    if (!activeItem && options.length > 0) {
        const firstOpt = options[0];
        const firstItem = Array.from(dropdown.querySelectorAll('.custom-select-item')).find(el => el.getAttribute('data-value') === firstOpt.value);
        if (firstItem) firstItem.classList.add('active');
        textSpan.textContent = firstOpt.textContent;
    } else if (options.length === 0) {
        textSpan.textContent = '';
    } else if (activeItem) {
        textSpan.textContent = activeItem.textContent;
    }
};
