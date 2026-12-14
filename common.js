/**
 * Общие функции для всех страниц.
 * Порядок разделов:
 * 1. Настройки
 * 2. Сессия сотрудника
 * 3. Текст и цены
 * 4. Запросы к API
 * 5. Ripple-эффект
 */

/* ==================== НАСТРОЙКИ ==================== */

const API_BASE = "/api";

/* ==================== СЕССИЯ СОТРУДНИКА ==================== */

// Данные сотрудника в браузере не хранятся: авторизация подтверждается
// только серверной HttpOnly-сессией, а интерфейс узнаёт о входе через /api/auth/me.

/* ==================== ТЕКСТ И ЦЕНЫ ==================== */

function normalizeText(value) {
    return String(value ?? "")
        .toLowerCase()
        .replaceAll("ё", "е")
        .trim();
}

const priceFormatter = new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
});

function formatPrice(value) {
    const num = Number(value);
    return priceFormatter.format(Number.isFinite(num) ? num : 0);
}

/* ==================== ЗАПРОСЫ К API ==================== */

/**
 * POST JSON на наш API.
 * Возвращает исходный response и разобранное тело ({} для пустого ответа).
 */
async function postJson(url, payload) {
    const response = await fetch(url, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Accept": "application/json"
        },
        credentials: "same-origin",
        body: JSON.stringify(payload)
    });

    const data = await response.json().catch(() => ({}));
    return { response, data };
}

/**
 * GET JSON с нашего API.
 * Возвращает response и разобранное тело (null, если ответ не JSON).
 */
async function getJson(url) {
    const response = await fetch(url, {
        method: "GET",
        headers: { "Accept": "application/json" },
        credentials: "same-origin"
    });

    const data = response.ok ? await response.json().catch(() => null) : null;
    return { response, data };
}

/* ==================== RIPPLE-ЭФФЕКТ ==================== */

const RIPPLE_SELECTOR = [
    ".button",
    ".card-btn",
    ".checkout-button",
    ".receipt-done-button",
    ".repeat-order",
    ".orders-state-action",
    ".auth-modal button[type='submit']",
    ".auth-modal button.custom-captcha-refresh",
    ".menu-user-top .login-button"
].join(", ");

function spawnRipple(button, clientX, clientY) {
    if (!button || button.disabled || button.getAttribute("aria-disabled") === "true") return;

    button.classList.add("has-ripple");

    const rect = button.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement("span");

    ripple.className = "ripple";
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${clientX - rect.left - size / 2}px`;
    ripple.style.top = `${clientY - rect.top - size / 2}px`;

    ripple.addEventListener("animationend", () => ripple.remove(), { once: true });

    const rippleHost = button.querySelector(".ripple-layer") || button;
    rippleHost.appendChild(ripple);

    void ripple.offsetWidth;
    ripple.classList.add("ripple-animate");
}

document.addEventListener("pointerenter", event => {
    const button = event.target.closest?.(RIPPLE_SELECTOR);
    if (!button) return;

    if (event.relatedTarget && button.contains(event.relatedTarget)) return;

    spawnRipple(button, event.clientX, event.clientY);
}, true);

/* ==================== ID СОТРУДНИКА В ШАПКЕ ==================== */

/**
 * Показывает ID в шапке страниц, где есть блок .page-session.
 * На главной этим управляет script.js, здесь — корзина и заказы.
 */
async function syncPageSession() {
    const idEl = document.querySelector(".page-session-id");
    const logoutBtn = document.querySelector(".page-session-logout");

    if (!idEl && !logoutBtn) return;

    try {
        const { response, data } = await getJson(`${API_BASE}/auth/me`);
        const authorized = response.ok && data?.authorized && data.employeeId;

        if (authorized) {
            if (idEl) {
                const label = `ID: ${data.employeeId}`;

                // Вошедший ID — не ссылка, поэтому заменяем её на обычный текст.
                if (idEl.tagName === "A") {
                    const span = document.createElement("span");
                    span.className = "page-session-id";
                    span.textContent = label;
                    idEl.replaceWith(span);
                } else {
                    idEl.textContent = label;
                }
            }

            if (logoutBtn) logoutBtn.hidden = false;
        } else {
            if (idEl) {
                idEl.textContent = "Войти по ID";

                if (idEl.tagName === "A") {
                    idEl.setAttribute("href", "/pages/index.html");
                }
            }

            if (logoutBtn) logoutBtn.hidden = true;
        }
    } catch {
        // Сервер недоступен — оставляем ссылку на вход.
    }
}

document.addEventListener("DOMContentLoaded", syncPageSession);

document.addEventListener("click", async event => {
    const button = event.target.closest?.(".page-session-logout");
    if (!button) return;

    button.disabled = true;

    await fetch(`${API_BASE}/auth/logout`, {
        method: "POST",
        credentials: "same-origin"
    }).catch(() => {});

    window.location.href = "/pages/index.html";
});
