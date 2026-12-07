/**
 * Общие функции для всех страниц.
 * API, сессия сотрудника, нормализация текста, цены и ripple-эффект.
 */

/* ==================== НАСТРОЙКИ ==================== */

const API_BASE = "/api";
const SESSION_KEY = "employeeId";

/* ==================== СЕССИЯ СОТРУДНИКА ==================== */

function getEmployeeId() {
    try {
        return sessionStorage.getItem(SESSION_KEY)?.trim() || "";
    } catch {
        return "";
    }
}

function saveEmployeeId(id) {
    try {
        sessionStorage.setItem(SESSION_KEY, id);
    } catch (error) {
        console.error(error);
    }
}

function clearEmployeeId() {
    try {
        sessionStorage.removeItem(SESSION_KEY);
    } catch (error) {
        console.error(error);
    }
}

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

/* ==================== RIPPLE-ЭФФЕКТ ==================== */

const RIPPLE_SELECTOR = [
    ".button",
    ".card-btn",
    ".checkout-button",
    ".receipt-done-button",
    ".auth-modal button[type='submit']",
    ".auth-modal button.custom-captcha-refresh",
    ".menu-user-top .login-button",
    ".menu-user-top .logout-button"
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
