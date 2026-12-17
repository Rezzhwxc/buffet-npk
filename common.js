/**
 * Общие функции для всех страниц.
 * Порядок разделов:
 * 1. Настройки
 * 2. Текст и цены
 * 3. Запросы к API
 * 4. Ripple-эффект
 * 5. Сессия сотрудника в шапке
 */

/* ==================== 1. НАСТРОЙКИ ==================== */

const API_BASE = "/api";

/* ==================== 2. ТЕКСТ И ЦЕНЫ ==================== */

function normalizeText(value) {
    return String(value ?? "")
        .toLowerCase()
        .replaceAll("ё", "е")
        .trim();
}

// Безопасно превращает значение в конечное число (иначе возвращает запасное).
function toFiniteNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

// Экранирует текст для вставки в HTML-шаблон (включая кавычки).
function escapeHtml(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

const priceFormatter = new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "RUB",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
});

function formatPrice(value) {
    return priceFormatter.format(toFiniteNumber(value, 0));
}

/* ==================== 3. ЗАПРОСЫ К API ==================== */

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
 * Возвращает response и разобранное тело (null, если тело не JSON),
 * в том числе для ответов с ошибкой — чтобы показать текст ошибки сервера.
 */
async function getJson(url) {
    const response = await fetch(url, {
        method: "GET",
        headers: { "Accept": "application/json" },
        credentials: "same-origin"
    });

    const data = await response.json().catch(() => null);
    return { response, data };
}

/* ==================== 4. RIPPLE-ЭФФЕКТ ==================== */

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

/* ==================== 5. СЕССИЯ СОТРУДНИКА В ШАПКЕ ==================== */

// Данные сотрудника в браузере не хранятся: вход подтверждается только
// серверной HttpOnly-сессией, а интерфейс узнаёт о нём через /api/auth/me.

/**
 * Показывает ID в шапке страниц, где есть блок .page-session.
 * На главной этим управляет script.js, здесь — корзина и заказы.
 */
async function syncPageSession() {
    const idEl = document.querySelector(".page-session-id");
    const loginLink = document.querySelector(".page-session-login");
    const logoutBtn = document.querySelector(".page-session-logout");

    if (!idEl && !loginLink && !logoutBtn) return;

    try {
        const { response, data } = await getJson(`${API_BASE}/auth/me`);
        const authorized = response.ok && data?.authorized && data.employeeId;

        if (authorized) {
            if (loginLink) loginLink.hidden = true;
            if (idEl) idEl.textContent = `ID: ${data.employeeId}`;
            if (logoutBtn) logoutBtn.hidden = false;
        } else {
            if (loginLink) {
                loginLink.hidden = false;
                loginLink.setAttribute("href", "/pages/index.html?login=1");
            }

            if (idEl) idEl.textContent = "Войти по ID";
            if (logoutBtn) logoutBtn.hidden = true;
        }
    } catch {
        // Сервер недоступен — оставляем кнопку входа.
    }
}

document.addEventListener("DOMContentLoaded", syncPageSession);

// Выход из аккаунта в шапке корзины и заказов.
document.addEventListener("click", async event => {
    const button = event.target.closest?.(".page-session-logout");
    if (!button || button.disabled) return;

    button.disabled = true;

    try {
        const response = await fetch(`${API_BASE}/auth/logout`, {
            method: "POST",
            credentials: "same-origin"
        });

        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        window.location.href = "/pages/index.html";
    } catch (error) {
        console.error("Не удалось выйти:", error);
        button.disabled = false;
    }
});
