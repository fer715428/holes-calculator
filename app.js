(() => {
    'use strict';

    const CONFIG = window.HOLE_CALCULATOR_CONFIG || {};
    const SCRIPT_URL = String(CONFIG.scriptUrl || '').trim();
    const STORAGE_KEY = 'holes-calculator-mini-app-v1';
    const ACCESS_KEY_STORAGE_KEY = 'holes-calculator-access-key-v1';
    const telegram = window.Telegram && window.Telegram.WebApp;
    const isTelegramLaunch = Boolean(telegram && typeof telegram.initData === 'string' && telegram.initData.length);
    const locale = CONFIG.locale || 'ru-RU';
    const currency = CONFIG.currencySymbol || CONFIG.currencyCode || '';
    const timestamp = () => new Date().toISOString();
    const makeId = prefix => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const cleanNumber = value => {
        const number = Number(value);
        return Number.isFinite(number) && number >= 0 ? number : 0;
    };
    const escapeHtml = value => String(value == null ? '' : value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);

    const seedItems = Array.isArray(CONFIG.fallbackItems) ? CONFIG.fallbackItems.map((item, index) => ({
        id: String(item.id || `seed-${index + 1}`),
        name: String(item.name || '').trim(),
        unit: String(item.unit || CONFIG.unitLabel || 'ед.').trim(),
        price: cleanNumber(item.price),
        initialCount: Math.floor(cleanNumber(item.count)),
        updatedAt: timestamp()
    })).filter(item => item.name) : [];

    function newProject(name) {
        return {
            id: makeId('object'),
            name: name || 'Объект А',
            note: '',
            archived: false,
            counts: {},
            updatedAt: timestamp()
        };
    }

    function confirmAction(message) {
        return new Promise(resolve => {
            resolveConfirmation = resolve;
            document.getElementById('confirm-message').textContent = message;
            const dialog = document.getElementById('confirm-dialog');
            if (typeof dialog.showModal === 'function') dialog.showModal();
            else dialog.setAttribute('open', '');
        });
    }

    function finishConfirmation(confirmed) {
        const dialog = document.getElementById('confirm-dialog');
        if (typeof dialog.close === 'function' && dialog.open) {
            dialog.close(confirmed ? 'confirm' : 'cancel');
            return;
        }
        dialog.removeAttribute('open');
        if (resolveConfirmation) resolveConfirmation(confirmed);
        resolveConfirmation = null;
    }

    function defaultState() {
        const project = {
            id: 'default-object',
            name: 'Объект А',
            note: '',
            archived: false,
            counts: Object.fromEntries(seedItems.map(item => [item.id, item.initialCount])),
            updatedAt: timestamp()
        };
        return {
            version: 1,
            items: seedItems,
            projects: [project],
            activeProjectId: project.id,
            history: []
        };
    }

    let hadLocalState = false;
    let apiReady = false;
    let legacyApiReady = false;
    let legacyCatalog = [];
    let syncing = false;
    let editingItemId = null;
    let editingProjectId = null;
    let showingArchived = false;
    let syncQueue = Promise.resolve();
    let noteTimer = 0;
    let toastTimer = 0;
    let resolveConfirmation = null;
    let state = defaultState();
    let accessKey = readStoredAccessKey();

    function readStoredAccessKey() {
        try {
            return localStorage.getItem(ACCESS_KEY_STORAGE_KEY) || '';
        } catch (error) {
            console.error('Unable to read the Google Sheets access key:', error);
            return '';
        }
    }

    function normalizeItem(item, index) {
        const name = String(item && item.name || '').trim();
        if (!name || name.toLocaleLowerCase(locale) === 'итого') return null;
        return {
            id: String(item.id || `item-${index + 1}`),
            name,
            unit: String(item.unit || CONFIG.unitLabel || 'ед.').trim(),
            price: cleanNumber(item.price),
            updatedAt: item.updatedAt || ''
        };
    }

    function normalizeProject(project, index) {
        const counts = {};
        const projectItems = project && (project.counts || project.items);
        if (projectItems && typeof projectItems === 'object') {
            Object.keys(projectItems).forEach(id => {
                counts[id] = Math.floor(cleanNumber(projectItems[id]));
            });
        }
        const status = String(project && project.status || '').trim().toLocaleLowerCase(locale);
        const archivedValue = project && project.archived;
        return {
            id: String(project && project.id || `object-${index + 1}`),
            name: String(project && project.name || `Объект ${index + 1}`).trim(),
            note: String(project && project.note || ''),
            archived: archivedValue === true || String(archivedValue).toLocaleLowerCase() === 'true' ||
                ['archived', 'archive', 'true', 'архив', 'в архиве', 'завершён', 'завершен'].includes(status),
            counts,
            updatedAt: project && project.updatedAt || ''
        };
    }

    function normalizeHistoryEntry(entry, index) {
        if (!entry || !entry.name) return null;
        return {
            id: String(entry.id || `history-${index}-${entry.date || entry.createdAt || ''}`),
            objectId: String(entry.objectId || ''),
            objectName: String(entry.objectName || entry.object || ''),
            itemId: String(entry.itemId || ''),
            name: String(entry.name),
            date: String(entry.date || entry.createdAt || timestamp()),
            count: Math.floor(cleanNumber(entry.count !== undefined ? entry.count : entry.total)),
            delta: Number(entry.delta !== undefined ? entry.delta : entry.change) || 0
        };
    }

    function ensureActiveProject() {
        let project = state.projects.find(item => item.id === state.activeProjectId && !item.archived);
        if (!project) project = state.projects.find(item => !item.archived);
        if (!project) {
            project = newProject(`Объект ${String.fromCharCode(65 + state.projects.length)}`);
            state.projects.push(project);
        }
        state.activeProjectId = project.id;
        return project;
    }

    function loadLocalState() {
        try {
            const saved = localStorage.getItem(STORAGE_KEY);
            if (!saved) return;
            const parsed = JSON.parse(saved);
            if (!parsed || !Array.isArray(parsed.projects) || !Array.isArray(parsed.items)) {
                throw new Error('Некорректный формат сохранённых данных');
            }
            state.items = parsed.items.map(normalizeItem).filter(Boolean);
            state.projects = parsed.projects.map(normalizeProject);
            state.history = Array.isArray(parsed.history)
                ? parsed.history.map(normalizeHistoryEntry).filter(Boolean).slice(-300)
                : [];
            state.activeProjectId = String(parsed.activeProjectId || '');
            hadLocalState = true;
        } catch (error) {
            setBanner('Не удалось прочитать сохранённые данные. Продолжаю с локальным прайсом.', 'warning');
            console.error('Unable to load local calculator data:', error);
        }
        ensureActiveProject();
    }

    function saveLocalState() {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
            hadLocalState = true;
            return true;
        } catch (error) {
            setBanner('Браузер не смог сохранить данные на устройстве. Проверьте свободное место и настройки хранилища.', 'warning');
            console.error('Unable to save calculator data:', error);
            return false;
        }
    }

    function haptic(kind, detail) {
        const feedback = isTelegramLaunch && telegram.HapticFeedback;
        if (!feedback) return;
        try {
            if (kind === 'impact' && typeof feedback.impactOccurred === 'function') feedback.impactOccurred(detail || 'light');
            if (kind === 'select' && typeof feedback.selectionChanged === 'function') feedback.selectionChanged();
            if (kind === 'success' && typeof feedback.notificationOccurred === 'function') feedback.notificationOccurred('success');
        } catch (error) {
            console.warn('Telegram haptic feedback is unavailable:', error);
        }
    }

    function setBanner(message, type) {
        const banner = document.getElementById('status-banner');
        if (!message) {
            banner.hidden = true;
            banner.textContent = '';
            return;
        }
        banner.textContent = message;
        banner.dataset.type = type || 'info';
        banner.hidden = false;
    }

    function isUnauthorizedPayload(payload) {
        return Boolean(payload && payload.ok === false && /unauthorized/i.test(String(payload.error || '')));
    }

    function updateAccessKeyButton() {
        const button = document.getElementById('access-key-button');
        button.textContent = accessKey ? 'Сменить ключ' : 'Ввести ключ';
        button.disabled = syncing;
        button.setAttribute('aria-label', accessKey ? 'Сменить ключ доступа' : 'Ввести ключ доступа');
    }

    function openAccessKeyDialog(message, errorMessage) {
        document.getElementById('access-key-message').textContent = message || 'Введите ключ, выданный владельцем таблицы.';
        const error = document.getElementById('access-key-error');
        error.textContent = errorMessage || '';
        error.hidden = !errorMessage;
        const input = document.getElementById('access-key-input');
        input.value = '';
        const dialog = document.getElementById('access-key-dialog');
        if (typeof dialog.showModal === 'function' && !dialog.open) dialog.showModal();
        else dialog.setAttribute('open', '');
        setTimeout(() => input.focus(), 0);
    }

    function closeAccessKeyDialog() {
        const dialog = document.getElementById('access-key-dialog');
        if (typeof dialog.close === 'function' && dialog.open) dialog.close();
        else dialog.removeAttribute('open');
        document.getElementById('access-key-input').value = '';
    }

    function storeAccessKey(key) {
        try {
            localStorage.setItem(ACCESS_KEY_STORAGE_KEY, key);
            accessKey = key;
            updateAccessKeyButton();
            return true;
        } catch (error) {
            console.error('Unable to save the Google Sheets access key:', error);
            return false;
        }
    }

    function forgetAccessKey() {
        accessKey = '';
        apiReady = false;
        legacyApiReady = false;
        try {
            localStorage.removeItem(ACCESS_KEY_STORAGE_KEY);
        } catch (error) {
            console.error('Unable to remove the Google Sheets access key:', error);
        }
        updateAccessKeyButton();
    }

    function requestAccessKeyAgain() {
        forgetAccessKey();
        setBanner('Ключ доступа не принят. Введите правильный ключ.', 'warning');
        openAccessKeyDialog('Сервер отклонил ключ. Введите его ещё раз.', 'Неверный ключ доступа.');
    }

    async function postToSheets(payload) {
        const response = await fetch(SCRIPT_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: JSON.stringify(payload)
        });
        if (response.status === 401) {
            requestAccessKeyAgain();
            throw new Error('Google Apps Script отклонил ключ доступа');
        }
        let result;
        try {
            result = await response.json();
        } catch (error) {
            if (!response.ok) throw new Error(`Google Apps Script вернул HTTP ${response.status}`);
            throw new Error('Google Apps Script вернул некорректный ответ');
        }
        if (isUnauthorizedPayload(result)) {
            requestAccessKeyAgain();
            throw new Error('Google Apps Script отклонил ключ доступа');
        }
        if (!response.ok) throw new Error(`Google Apps Script вернул HTTP ${response.status}`);
        if (result && result.ok === false) throw new Error(String(result.error || 'Не удалось сохранить данные в Google Sheets'));
        if (!result || result.ok !== true) {
            throw new Error('Сервер не подтвердил сохранение: в ответе отсутствует ok: true.');
        }
        return result;
    }

    function reportSyncFailure(error) {
        const reason = error && error.message ? ` ${error.message}` : '';
        document.getElementById('save-status').textContent =
            `Сохранено локально, но Google Sheets не подтвердили сохранение.${reason}`;
        showToast('Не удалось сохранить в Google Sheets');
    }

    function showToast(message) {
        const toast = document.getElementById('toast');
        toast.textContent = message;
        toast.classList.add('visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('visible'), 2200);
    }

    function formatMoney(amount) {
        const formatted = cleanNumber(amount).toLocaleString(locale, { maximumFractionDigits: 2 });
        return currency ? `${formatted} ${currency}` : formatted;
    }

    function activeProject() {
        return ensureActiveProject();
    }

    function projectTotal(project) {
        return state.items.reduce((sum, item) => sum + cleanNumber(project.counts[item.id]) * item.price, 0);
    }

    function activeTotal() {
        return state.projects.filter(project => !project.archived).reduce((sum, project) => sum + projectTotal(project), 0);
    }

    function saveState(options) {
        const settings = options || {};
        const saved = saveLocalState();
        if (settings.haptic && saved) haptic('select');
        const status = document.getElementById('save-status');
        status.textContent = saved ? 'Сохранено на этом устройстве.' : 'Изменения пока хранятся только в памяти страницы.';
        if (!settings.sync) return;
        if (apiReady) queueRemoteSave(settings.historyEntry || null);
        else if (legacyApiReady && settings.legacyChange) {
            if (settings.legacyChange.projectId === 'default-object' && legacyCatalogMatches()) {
                queueLegacyCount(settings.legacyChange);
            } else {
                document.getElementById('save-status').textContent =
                    'Локальная копия сохранена; для синхронизации этого объекта или изменённого прайса обновите Apps Script.';
            }
        } else if (legacyApiReady) {
            document.getElementById('save-status').textContent =
                'Локальная копия сохранена; для синхронизации объектов и прайса обновите Apps Script.';
        } else {
            reportSyncFailure(new Error('Нет подтверждённого подключения к серверу.'));
        }
    }

    function legacyCatalogMatches() {
        return state.items.length === legacyCatalog.length && state.items.every((item, index) =>
            item.id === legacyCatalog[index].id &&
            item.name === legacyCatalog[index].name &&
            item.unit === legacyCatalog[index].unit &&
            item.price === legacyCatalog[index].price
        );
    }

    function queueRemoteSave(historyEntry) {
        const payload = {
            action: 'saveState',
            apiVersion: 2,
            key: accessKey,
            catalog: state.items.map(item => ({
                id: item.id,
                name: item.name,
                unit: item.unit,
                price: item.price
            })),
            objects: state.projects.map(project => ({
                id: project.id,
                name: project.name,
                note: project.note,
                status: project.archived ? 'Архив' : 'Активный',
                archived: project.archived,
                items: project.counts,
                updatedAt: project.updatedAt
            })),
            historyEntry: historyEntry ? {
                date: historyEntry.date,
                object: historyEntry.objectName,
                name: historyEntry.name,
                change: historyEntry.delta,
                total: historyEntry.count
            } : null
        };
        syncQueue = syncQueue.then(() => postToSheets(payload)).then(() => {
            document.getElementById('save-status').textContent = 'Сохранено на устройстве и подтверждено Google Sheets.';
        }).catch(error => {
            reportSyncFailure(error);
            console.error('Unable to send calculator data to Google Sheets:', error);
        });
    }

    function queueLegacyCount(change) {
        const payload = {
            key: accessKey,
            row: change.itemIndex + 2,
            count: change.count,
            delta: change.delta
        };
        syncQueue = syncQueue.then(() => postToSheets(payload)).catch(error => {
            reportSyncFailure(error);
            console.error('Unable to send legacy calculator update:', error);
        });
    }

    function renderProjectSelector() {
        const select = document.getElementById('project-select');
        const activeProjects = state.projects.filter(project => !project.archived);
        select.innerHTML = activeProjects.map(project =>
            `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name)}</option>`
        ).join('');
        select.value = state.activeProjectId;
        document.getElementById('active-project-title').textContent = activeProject().name;
    }

    function renderItems() {
        const project = activeProject();
        const search = document.getElementById('item-search').value.trim().toLocaleLowerCase(locale);
        const items = state.items.filter(item => item.name.toLocaleLowerCase(locale).includes(search));
        const list = document.getElementById('items-list');
        if (!items.length) {
            list.innerHTML = `<div class="empty-state">${state.items.length
                ? 'Ничего не найдено. Измените запрос.'
                : 'Прайс пока пуст. Добавьте виды работ в разделе «Прайс».'}</div>`;
            return;
        }
        list.innerHTML = items.map(item => {
            const count = Math.floor(cleanNumber(project.counts[item.id]));
            return `
                <article class="item-card">
                    <div>
                        <div class="item-name">${escapeHtml(item.name)}</div>
                        <div class="item-price">${formatMoney(item.price)} / ${escapeHtml(item.unit || CONFIG.unitLabel || 'ед.')}</div>
                    </div>
                    <div class="quantity-controls" aria-label="${escapeHtml(item.name)}">
                        <button class="quantity-button" type="button" data-action="count" data-id="${escapeHtml(item.id)}" data-delta="-1" aria-label="Уменьшить ${escapeHtml(item.name)}">−</button>
                        <span class="quantity" aria-live="polite">${count}</span>
                        <button class="quantity-button" type="button" data-action="count" data-id="${escapeHtml(item.id)}" data-delta="1" aria-label="Увеличить ${escapeHtml(item.name)}">+</button>
                    </div>
                </article>`;
        }).join('');
    }

    function renderSummary() {
        const projects = state.projects.filter(project => showingArchived ? project.archived : !project.archived);
        document.getElementById('summary-total').textContent = formatMoney(activeTotal());
        const list = document.getElementById('projects-list');
        if (!projects.length) {
            list.innerHTML = `<div class="empty-state">${showingArchived ? 'Архив пуст.' : 'Активных объектов пока нет.'}</div>`;
            return;
        }
        list.innerHTML = projects.map(project => {
            const quantity = Object.values(project.counts).reduce((sum, count) => sum + Math.floor(cleanNumber(count)), 0);
            const openButton = project.archived ? '' : `<button class="button button-primary" type="button" data-project-action="open" data-id="${escapeHtml(project.id)}">Открыть</button>`;
            const archiveButton = project.archived
                ? `<button class="button button-secondary" type="button" data-project-action="restore" data-id="${escapeHtml(project.id)}">Восстановить</button>`
                : `<button class="button button-secondary" type="button" data-project-action="archive" data-id="${escapeHtml(project.id)}">В архив</button>`;
            return `
                <article class="project-card">
                    <div class="project-card-header">
                        <div>
                            <h3>${escapeHtml(project.name)}</h3>
                            <div class="project-meta">${quantity} шт. · ${project.archived ? 'В архиве' : 'Активный объект'}</div>
                        </div>
                        <strong class="project-total">${formatMoney(projectTotal(project))}</strong>
                    </div>
                    ${project.note ? `<p class="muted">${escapeHtml(project.note)}</p>` : ''}
                    <div class="card-actions">
                        ${openButton}
                        <button class="button button-secondary" type="button" data-project-action="rename" data-id="${escapeHtml(project.id)}">Переименовать</button>
                        ${archiveButton}
                        <button class="button button-secondary danger-button" type="button" data-project-action="delete" data-id="${escapeHtml(project.id)}">Удалить</button>
                    </div>
                </article>`;
        }).join('');
    }

    function renderHistory() {
        const list = document.getElementById('history-list');
        const entries = state.history.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 100);
        if (!entries.length) {
            list.innerHTML = '<div class="empty-state">Изменений пока нет.</div>';
            return;
        }
        list.innerHTML = entries.map(entry => {
            const date = new Date(entry.date);
            const displayDate = Number.isNaN(date.getTime()) ? entry.date : date.toLocaleString(locale);
            const delta = entry.delta > 0 ? `+${entry.delta}` : String(entry.delta);
            return `
                <article class="history-card">
                    <div class="project-card-header">
                        <div>
                            <h3>${escapeHtml(entry.name)}</h3>
                            <div class="history-meta">${escapeHtml(entry.objectName)} · ${escapeHtml(displayDate)}</div>
                        </div>
                        <strong class="project-total">${escapeHtml(delta)}</strong>
                    </div>
                    <div class="history-meta">После изменения: ${entry.count} шт.</div>
                </article>`;
        }).join('');
    }

    function renderCatalog() {
        const list = document.getElementById('catalog-list');
        if (!state.items.length) {
            list.innerHTML = '<div class="empty-state">Добавьте первую работу или диаметр.</div>';
            return;
        }
        list.innerHTML = state.items.map(item => `
            <article class="catalog-card">
                <div>
                    <h3>${escapeHtml(item.name)}</h3>
                    <div class="item-price">${formatMoney(item.price)} / ${escapeHtml(item.unit || CONFIG.unitLabel || 'ед.')}</div>
                </div>
                <div class="card-actions">
                    <button class="button button-secondary" type="button" data-item-action="edit" data-id="${escapeHtml(item.id)}">Изменить</button>
                    <button class="button button-secondary danger-button" type="button" data-item-action="delete" data-id="${escapeHtml(item.id)}">Удалить</button>
                </div>
            </article>`).join('');
    }

    function render() {
        renderProjectSelector();
        document.getElementById('project-note').value = activeProject().note;
        renderItems();
        renderSummary();
        renderHistory();
        renderCatalog();
        document.getElementById('grand-total').textContent = formatMoney(projectTotal(activeProject()));
    }

    function switchView(view) {
        document.querySelectorAll('[data-view]').forEach(button => {
            const active = button.dataset.view === view;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        document.querySelectorAll('[data-screen]').forEach(screen => {
            const active = screen.dataset.screen === view;
            screen.hidden = !active;
            screen.classList.toggle('active', active);
        });
        haptic('select');
        if (view === 'summary') renderSummary();
        if (view === 'history') renderHistory();
    }

    function addHistory(project, item, delta, count) {
        const entry = {
            id: makeId('history'),
            objectId: project.id,
            objectName: project.name,
            itemId: item.id,
            name: item.name,
            date: timestamp(),
            count,
            delta
        };
        state.history.push(entry);
        state.history = state.history.slice(-300);
        return entry;
    }

    function changeCount(id, delta, button) {
        const project = activeProject();
        const item = state.items.find(candidate => candidate.id === id);
        if (!item) return;
        haptic('impact', 'light');
        const current = Math.floor(cleanNumber(project.counts[id]));
        const next = Math.max(0, current + delta);
        if (next === current) return;
        project.counts[id] = next;
        project.updatedAt = timestamp();
        const historyEntry = addHistory(project, item, delta, next);
        saveState({
            sync: true,
            haptic: true,
            historyEntry,
            legacyChange: {
                projectId: project.id,
                itemIndex: state.items.indexOf(item),
                count: next,
                delta
            }
        });
        button.parentElement.querySelector('.quantity').textContent = String(next);
        document.getElementById('grand-total').textContent = formatMoney(projectTotal(project));
    }

    function openProjectDialog(project) {
        editingProjectId = project ? project.id : null;
        document.getElementById('project-dialog-title').textContent = project ? 'Переименовать объект' : 'Новый объект';
        document.getElementById('project-name').value = project ? project.name : '';
        const dialog = document.getElementById('project-dialog');
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        setTimeout(() => document.getElementById('project-name').focus(), 0);
    }

    function closeProjectDialog() {
        const dialog = document.getElementById('project-dialog');
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    }

    function saveProjectName(name) {
        const cleanName = name.trim();
        if (!cleanName) return;
        if (editingProjectId) {
            const project = state.projects.find(item => item.id === editingProjectId);
            if (!project) return;
            project.name = cleanName;
            project.updatedAt = timestamp();
        } else {
            const project = newProject(cleanName);
            state.projects.push(project);
            state.activeProjectId = project.id;
            switchView('calculator');
        }
        closeProjectDialog();
        saveState({ sync: true, haptic: true });
        render();
    }

    async function importLegacyHistory() {
        try {
            const url = new URL(SCRIPT_URL);
            url.searchParams.set('type', 'history');
            url.searchParams.set('key', accessKey);
            const response = await fetch(url.toString());
            if (response.status === 401) {
                requestAccessKeyAgain();
                return false;
            }
            const payload = await response.json();
            if (isUnauthorizedPayload(payload)) {
                requestAccessKeyAgain();
                return false;
            }
            if (!response.ok) throw new Error(`Google Apps Script вернул HTTP ${response.status}`);
            const rows = payload;
            if (!Array.isArray(rows)) return true;
            const imported = rows.map((entry, index) => normalizeHistoryEntry({
                ...entry,
                id: `legacy-history-${index}-${entry.date || ''}`,
                objectId: 'default-object',
                objectName: 'Объект А'
            }, index)).filter(Boolean);
            if (!hadLocalState) state.history = imported.slice(-300);
            else {
                const history = new Map(state.history.map(entry => [entry.id, entry]));
                imported.forEach(entry => {
                    if (!history.has(entry.id)) history.set(entry.id, entry);
                });
                state.history = Array.from(history.values()).slice(-300);
            }
            return true;
        } catch (error) {
            console.warn('Legacy Google Sheets history could not be loaded:', error);
            return true;
        }
    }

    async function handleProjectAction(action, id) {
        const project = state.projects.find(item => item.id === id);
        if (!project) return;
        if (action === 'open') {
            state.activeProjectId = project.id;
            saveState();
            render();
            switchView('calculator');
            return;
        }
        if (action === 'rename') {
            openProjectDialog(project);
            return;
        }
        if (action === 'archive' || action === 'restore') {
            project.archived = action === 'archive';
            project.updatedAt = timestamp();
            if (project.archived && state.activeProjectId === project.id) ensureActiveProject();
            saveState({ sync: true, haptic: true });
            render();
            return;
        }
        if (action === 'delete' && await confirmAction(`Удалить объект «${project.name}» и его расчёты?`)) {
            state.projects = state.projects.filter(item => item.id !== id);
            if (state.activeProjectId === id) state.activeProjectId = '';
            ensureActiveProject();
            saveState({ sync: true, haptic: true });
            render();
        }
    }

    function resetItemForm() {
        editingItemId = null;
        document.getElementById('item-form').reset();
        document.getElementById('item-save').textContent = 'Добавить';
        document.getElementById('item-cancel').hidden = true;
    }

    function editItem(id) {
        const item = state.items.find(candidate => candidate.id === id);
        if (!item) return;
        editingItemId = id;
        document.getElementById('item-name').value = item.name;
        document.getElementById('item-price').value = item.price;
        document.getElementById('item-unit').value = item.unit || CONFIG.unitLabel || '';
        document.getElementById('item-save').textContent = 'Сохранить';
        document.getElementById('item-cancel').hidden = false;
        document.getElementById('item-name').focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function saveItem(name, price, unit) {
        const cleanName = name.trim();
        const cleanPrice = Number(price);
        if (!cleanName || !Number.isFinite(cleanPrice) || cleanPrice < 0) return;
        const cleanUnit = String(unit || CONFIG.unitLabel || 'ед.').trim();
        if (editingItemId) {
            const item = state.items.find(candidate => candidate.id === editingItemId);
            if (!item) return;
            item.name = cleanName;
            item.unit = cleanUnit;
            item.price = cleanPrice;
            item.updatedAt = timestamp();
        } else {
            state.items.push({ id: makeId('item'), name: cleanName, unit: cleanUnit, price: cleanPrice, updatedAt: timestamp() });
        }
        resetItemForm();
        saveState({ sync: true, haptic: true });
        render();
        showToast('Прайс обновлён');
    }

    async function deleteItem(id) {
        const item = state.items.find(candidate => candidate.id === id);
        if (!item || !await confirmAction(`Удалить «${item.name}» из прайса и всех объектов?`)) return;
        state.items = state.items.filter(candidate => candidate.id !== id);
        state.projects.forEach(project => {
            delete project.counts[id];
            project.updatedAt = timestamp();
        });
        saveState({ sync: true, haptic: true });
        render();
    }

    async function copyReceipt(content) {
        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(content);
                showToast('Расчёт скопирован');
                haptic('success');
                return true;
            }
        } catch (error) {
            console.warn('Clipboard API is unavailable:', error);
        }
        const field = document.createElement('textarea');
        field.value = content;
        field.setAttribute('readonly', '');
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (copied) {
            showToast('Расчёт скопирован');
            haptic('success');
        }
        return copied;
    }

    function showReceiptDialog(content) {
        const dialog = document.getElementById('receipt-dialog');
        const field = document.getElementById('receipt-text');
        const sendStatus = document.getElementById('receipt-send-status');
        field.value = content;
        sendStatus.textContent = '';
        sendStatus.hidden = true;
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        field.focus();
        field.select();
    }

    async function sendReceiptToBot() {
        const user = telegram && telegram.initDataUnsafe && telegram.initDataUnsafe.user;
        const chatId = user && user.id;
        if (!chatId) {
            showToast('Отправка работает только внутри Telegram-бота');
            return;
        }

        const key = readStoredAccessKey();
        if (!key) {
            openAccessKeyDialog('Чтобы отправить чек, сначала введите ключ доступа.');
            showToast('Сначала введите ключ доступа');
            return;
        }

        const project = activeProject();
        const items = state.items
            .map(item => {
                const qty = Math.floor(cleanNumber(project.counts[item.id]));
                if (qty <= 0) return null;
                const price = cleanNumber(item.price);
                return {
                    name: item.name,
                    unit: item.unit || CONFIG.unitLabel || 'ед.',
                    qty,
                    price,
                    sum: qty * price
                };
            })
            .filter(Boolean);
        const total = items.reduce((sum, item) => sum + item.sum, 0);
        const today = new Date();
        const date = [
            String(today.getDate()).padStart(2, '0'),
            String(today.getMonth() + 1).padStart(2, '0'),
            today.getFullYear()
        ].join('.');
        const payload = {
            action: 'sendReceipt',
            key,
            chatId,
            fileName: `Чек_${project.name}`,
            objectName: project.name,
            note: project.note,
            date,
            items,
            total,
            caption: `Чек по объекту: ${project.name}`
        };
        const button = document.getElementById('receipt-send');
        const status = document.getElementById('receipt-send-status');
        button.disabled = true;
        button.textContent = 'Отправка...';
        status.textContent = '';
        status.hidden = true;
        try {
            await postToSheets(payload);
            showToast('PDF-чек отправлен в бот');
            haptic('success');
        } catch (error) {
            const message = error && error.message ? error.message : 'Не удалось отправить PDF-чек.';
            status.textContent = message;
            status.hidden = false;
            showToast(message);
            console.error('Unable to send PDF receipt to Telegram bot:', error);
        } finally {
            button.disabled = false;
            button.textContent = 'Отправить PDF в бот';
        }
    }

    function createReceipt() {
        const project = activeProject();
        const lines = state.items
            .filter(item => cleanNumber(project.counts[item.id]) > 0)
            .map(item => {
                const count = Math.floor(cleanNumber(project.counts[item.id]));
                return `${item.name} — ${count} × ${formatMoney(item.price)} / ${item.unit || CONFIG.unitLabel || 'ед.'} = ${formatMoney(count * item.price)}`;
            });
        const content = [
            `Расчёт: ${project.name}`,
            project.note.trim() ? `Заметка: ${project.note.trim()}` : '',
            '',
            ...(lines.length ? lines : ['Позиции не добавлены.']),
            '',
            `Итого: ${formatMoney(projectTotal(project))}`
        ].filter((line, index, all) => line !== '' || all[index - 1] !== '').join('\n');
        showReceiptDialog(content);
    }

    function normalizeRemotePayload(payload) {
        if (!payload || payload.ok === false) return null;
        if (Array.isArray(payload.catalog) && Array.isArray(payload.objects)) {
            const items = payload.catalog.map(normalizeItem).filter(Boolean);
            const projects = payload.objects.map((project, index) => normalizeProject(project, index));
            const projectByName = new Map(projects.map(project => [project.name, project.id]));
            const itemByName = new Map(items.map(item => [item.name, item.id]));
            const history = Array.isArray(payload.history) ? payload.history.map((entry, index) =>
                normalizeHistoryEntry({
                    ...entry,
                    objectId: entry.objectId || projectByName.get(String(entry.object || '')) || '',
                    objectName: entry.objectName || entry.object,
                    itemId: entry.itemId || itemByName.get(String(entry.name || '')) || ''
                }, index)
            ).filter(Boolean) : [];
            return { items, projects, history, authoritative: true };
        }
        if (payload.apiVersion !== 2 || !Array.isArray(payload.items) || !Array.isArray(payload.projects)) return null;
        return {
            items: payload.items.map(normalizeItem).filter(Boolean),
            projects: payload.projects.map(normalizeProject),
            history: Array.isArray(payload.history) ? payload.history.map(normalizeHistoryEntry).filter(Boolean) : [],
            authoritative: false
        };
    }

    function mergeByTimestamp(localItems, remoteItems) {
        const map = new Map();
        localItems.forEach(item => map.set(item.id, item));
        remoteItems.forEach(remote => {
            const local = map.get(remote.id);
            if (!local || String(remote.updatedAt || '') > String(local.updatedAt || '')) map.set(remote.id, remote);
        });
        return Array.from(map.values());
    }

    function importLegacyRows(rows) {
        const imported = rows.map((row, index) => normalizeItem({
            id: row.id || `item-${index + 2}`,
            name: row.name,
            price: row.price,
            unit: row.unit
        }, index)).filter(Boolean);
        legacyCatalog = imported.map(item => ({ id: item.id, name: item.name, unit: item.unit, price: item.price }));
        if (!hadLocalState) state.items = imported;
        else {
            const items = new Map(state.items.map(item => [item.id, item]));
            imported.forEach(item => {
                if (!items.has(item.id)) items.set(item.id, item);
            });
            state.items = Array.from(items.values());
        }
        if (!hadLocalState) {
            const project = ensureActiveProject();
            rows.forEach((row, index) => {
                const item = imported[index];
                if (item) project.counts[item.id] = Math.floor(cleanNumber(row.count));
            });
        }
        setBanner('Подключён старый формат таблицы. Обновите Apps Script по инструкции в README, чтобы включить независимые объекты и синхронизацию прайса.', 'warning');
        render();
    }

    async function loadSheets() {
        if (!SCRIPT_URL) {
            setBanner('Google Sheets не настроены. Работаю с локальным хранилищем устройства.', 'warning');
            return;
        }
        if (!accessKey) {
            openAccessKeyDialog();
            return;
        }
        syncing = true;
        updateAccessKeyButton();
        try {
            const url = new URL(SCRIPT_URL);
            url.searchParams.set('type', 'app');
            url.searchParams.set('key', accessKey);
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), 10000);
            let response;
            try {
                response = await fetch(url.toString(), { signal: controller.signal });
            } finally {
                clearTimeout(timeout);
            }
            let payload;
            try {
                payload = await response.json();
            } catch (error) {
                if (response.status === 401) {
                    requestAccessKeyAgain();
                    return;
                }
                if (!response.ok) throw new Error(`Google Apps Script вернул HTTP ${response.status}`);
                throw error;
            }
            if (isUnauthorizedPayload(payload)) {
                requestAccessKeyAgain();
                return;
            }
            if (!response.ok) throw new Error(`Google Apps Script вернул HTTP ${response.status}`);
            if (payload && payload.ok === false) throw new Error(String(payload.error || 'Apps Script отклонил запрос'));
            if (Array.isArray(payload)) {
                legacyApiReady = true;
                apiReady = false;
                importLegacyRows(payload);
                if (await importLegacyHistory() === false) return;
                saveLocalState();
                render();
                closeAccessKeyDialog();
                return;
            }
            const remote = normalizeRemotePayload(payload);
            if (!remote) throw new Error('Apps Script использует неподдерживаемую схему данных');
            apiReady = true;
            legacyApiReady = false;
            if (remote.authoritative) {
                state.items = remote.items;
                state.projects = remote.projects;
                const localHistory = new Map(state.history.map(entry => [entry.id, entry]));
                remote.history.forEach(entry => {
                    if (!localHistory.has(entry.id)) localHistory.set(entry.id, entry);
                });
                state.history = Array.from(localHistory.values()).slice(-300);
            } else if (hadLocalState) {
                state.items = mergeByTimestamp(state.items, remote.items, normalizeItem);
                state.projects = mergeByTimestamp(state.projects, remote.projects, normalizeProject);
                const localHistory = new Map(state.history.map(entry => [entry.id, entry]));
                remote.history.forEach(entry => {
                    if (!localHistory.has(entry.id)) localHistory.set(entry.id, entry);
                });
                state.history = Array.from(localHistory.values()).slice(-300);
            } else {
                state.items = remote.items;
                state.projects = remote.projects;
                state.history = remote.history.slice(-300);
            }
            ensureActiveProject();
            setBanner('', '');
            saveLocalState();
            render();
            closeAccessKeyDialog();
        } catch (error) {
            apiReady = false;
            legacyApiReady = false;
            let message = 'Не удалось подключиться к Google Sheets.';
            if (error.name === 'AbortError') message = 'Истекло время ожидания Google Sheets.';
            else if (/HTTP \d+/.test(error.message || '')) message = `Google Apps Script вернул ${error.message.match(/HTTP \d+/)[0]}.`;
            else if ((error.message || '').includes('неподдерживаемую схему')) message = error.message;
            setBanner(`${message} Работа продолжится с локальными данными.`, 'warning');
            if (document.getElementById('access-key-dialog').open && accessKey) {
                const error = document.getElementById('access-key-error');
                error.textContent = `${message} Проверьте соединение и попробуйте снова.`;
                error.hidden = false;
            }
            console.warn('Google Sheets could not be loaded:', error);
        } finally {
            syncing = false;
            updateAccessKeyButton();
        }
    }

    function initializeTelegram() {
        if (!isTelegramLaunch) return;
        try {
            telegram.ready();
            telegram.expand();
            document.getElementById('telegram-badge').hidden = false;
            applyTelegramTheme();
            if (typeof telegram.onEvent === 'function') telegram.onEvent('themeChanged', applyTelegramTheme);
        } catch (error) {
            console.warn('Telegram Web App initialization failed:', error);
        }
    }

    function applyTelegramTheme() {
        const params = telegram && telegram.themeParams || {};
        const scheme = telegram && telegram.colorScheme;
        document.documentElement.dataset.theme = scheme || 'light';
        document.documentElement.style.colorScheme = scheme === 'dark' ? 'dark' : 'light';
        if (params.bg_color) document.querySelector('meta[name="theme-color"]').content = params.bg_color;
        const background = params.bg_color || params.secondary_bg_color;
        if (telegram && typeof telegram.setHeaderColor === 'function' && background) telegram.setHeaderColor(background);
        if (telegram && typeof telegram.setBackgroundColor === 'function' && params.bg_color) telegram.setBackgroundColor(params.bg_color);
    }

    document.addEventListener('click', event => {
        const viewButton = event.target.closest('[data-view]');
        if (viewButton) {
            switchView(viewButton.dataset.view);
            return;
        }
        const countButton = event.target.closest('[data-action="count"]');
        if (countButton) {
            changeCount(countButton.dataset.id, Number(countButton.dataset.delta), countButton);
            return;
        }
        const projectButton = event.target.closest('[data-project-action]');
        if (projectButton) {
            handleProjectAction(projectButton.dataset.projectAction, projectButton.dataset.id);
            return;
        }
        const itemButton = event.target.closest('[data-item-action]');
        if (itemButton) {
            if (itemButton.dataset.itemAction === 'edit') editItem(itemButton.dataset.id);
            if (itemButton.dataset.itemAction === 'delete') deleteItem(itemButton.dataset.id);
        }
    });

    document.getElementById('project-select').addEventListener('change', event => {
        state.activeProjectId = event.target.value;
        saveState();
        render();
        haptic('select');
    });
    document.getElementById('new-project').addEventListener('click', () => {
        haptic('impact', 'light');
        openProjectDialog(null);
    });
    document.getElementById('project-cancel').addEventListener('click', closeProjectDialog);
    document.getElementById('project-form').addEventListener('submit', event => {
        event.preventDefault();
        saveProjectName(document.getElementById('project-name').value);
    });
    document.getElementById('project-dialog').addEventListener('click', event => {
        if (event.target === event.currentTarget) closeProjectDialog();
    });
    document.getElementById('confirm-cancel').addEventListener('click', () => {
        finishConfirmation(false);
    });
    document.getElementById('confirm-accept').addEventListener('click', () => {
        finishConfirmation(true);
    });
    document.getElementById('confirm-dialog').addEventListener('close', event => {
        if (!resolveConfirmation) return;
        resolveConfirmation(event.currentTarget.returnValue === 'confirm');
        resolveConfirmation = null;
    });
    document.getElementById('confirm-dialog').addEventListener('cancel', () => {
        if (!resolveConfirmation) return;
        resolveConfirmation(false);
        resolveConfirmation = null;
    });
    document.getElementById('receipt-close').addEventListener('click', () => {
        const dialog = document.getElementById('receipt-dialog');
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
    });
    document.getElementById('receipt-copy').addEventListener('click', async () => {
        const copied = await copyReceipt(document.getElementById('receipt-text').value);
        if (copied) {
            const dialog = document.getElementById('receipt-dialog');
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
        } else {
            document.getElementById('receipt-text').focus();
            document.getElementById('receipt-text').select();
            showToast('Текст выделен — скопируйте его вручную');
        }
    });
    document.getElementById('receipt-send').addEventListener('click', sendReceiptToBot);
    document.getElementById('project-note').addEventListener('input', event => {
        const project = activeProject();
        project.note = event.target.value;
        project.updatedAt = timestamp();
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => saveState({ sync: true }), 450);
    });
    document.getElementById('item-search').addEventListener('input', renderItems);
    document.getElementById('archive-toggle').addEventListener('click', event => {
        showingArchived = !showingArchived;
        event.currentTarget.textContent = showingArchived ? 'Активные' : 'Архив';
        event.currentTarget.setAttribute('aria-pressed', String(showingArchived));
        renderSummary();
        haptic('select');
    });
    document.getElementById('item-form').addEventListener('submit', event => {
        event.preventDefault();
        saveItem(
            document.getElementById('item-name').value,
            document.getElementById('item-price').value,
            document.getElementById('item-unit').value
        );
    });
    document.getElementById('item-cancel').addEventListener('click', resetItemForm);
    document.getElementById('receipt-button').addEventListener('click', createReceipt);
    document.getElementById('refresh-data').addEventListener('click', async () => {
        if (syncing) return;
        setBanner('Обновляю данные…', 'info');
        await loadSheets();
        if (apiReady) showToast('Данные обновлены');
    });
    document.getElementById('access-key-button').addEventListener('click', () => {
        forgetAccessKey();
        setBanner('', '');
        openAccessKeyDialog('Введите новый ключ доступа.');
    });
    document.getElementById('access-key-form').addEventListener('submit', async event => {
        event.preventDefault();
        const key = document.getElementById('access-key-input').value.trim();
        const error = document.getElementById('access-key-error');
        if (!key) {
            error.textContent = 'Введите ключ доступа.';
            error.hidden = false;
            return;
        }
        if (!storeAccessKey(key)) {
            error.textContent = 'Не удалось сохранить ключ на устройстве. Проверьте настройки браузера.';
            error.hidden = false;
            return;
        }
        const submit = document.getElementById('access-key-submit');
        submit.disabled = true;
        try {
            await loadSheets();
        } finally {
            submit.disabled = false;
        }
    });

    initializeTelegram();
    document.title = String(CONFIG.title || 'Калькулятор отверстий');
    document.getElementById('app-title').textContent = document.title;
    document.getElementById('total-label').textContent = String(CONFIG.totalLabel || 'Итого по объекту');
    updateAccessKeyButton();
    loadLocalState();
    if (!hadLocalState && !state.items.length && seedItems.length) state.items = seedItems;
    render();
    loadSheets();
})();
