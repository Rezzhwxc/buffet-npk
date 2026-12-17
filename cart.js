/**
 * Корзина: хранение в localStorage и операции с товарами.
 * Используется на страницах меню и корзины.
 * Порядок разделов:
 * 1. Настройки
 * 2. Хранилище
 * 3. Операции
 * 4. Итоги
 * 5. Счётчик в кнопке
 */

/* ==================== 1. НАСТРОЙКИ ==================== */

const CART_KEY = "cart";
const MAX_QTY = 99;

/* ==================== 2. ХРАНИЛИЩЕ ==================== */

// Приводит позицию корзины к безопасному виду: числа остаются числами,
// даже если localStorage отредактировали вручную или данные повреждены.
function normalizeCartItem(raw) {
    if (!raw || typeof raw !== "object") return null;

    const code = String(raw.code ?? "").trim();
    if (!code) return null;

    const numQty = Math.floor(Number(raw.qty));
    const price = Number(raw.price);

    return {
        ...raw,
        code,
        name: String(raw.name ?? "Без названия"),
        price: Number.isFinite(price) ? Math.max(0, price) : 0,
        qty: Number.isFinite(numQty) ? Math.min(Math.max(numQty, 1), MAX_QTY) : 1,
        category: String(raw.category ?? "").trim(),
        image: String(raw.image ?? "").trim()
    };
}

function getCart() {
    try {
        const cart = JSON.parse(localStorage.getItem(CART_KEY));
        if (!Array.isArray(cart)) return [];
        return cart.map(normalizeCartItem).filter(Boolean);
    } catch {
        return [];
    }
}

function saveCart(cart) {
    try {
        localStorage.setItem(CART_KEY, JSON.stringify(cart));
        window.dispatchEvent(new Event("cart:updated"));
    } catch (error) {
        console.error(error);
    }
}

/* ==================== 3. ОПЕРАЦИИ ==================== */

function addToCart(product) {
    if (!product || typeof product !== "object") return;

    const code = String(product.code ?? "").trim();
    if (!code) return;

    const cart = getCart();
    const item = cart.find(i => i.code === code);
    const price = Number(product.price);

    if (item) {
        item.qty = Math.min(item.qty + 1, MAX_QTY);

        // Дозаполняем данные, если товар попал в корзину раньше без них.
        if (!item.category && product.category) {
            item.category = String(product.category).trim();
        }
        if (!item.image && product.image) {
            item.image = String(product.image).trim();
        }
    } else {
        cart.push({
            code,
            name: String(product.name ?? "Без названия"),
            price: Number.isFinite(price) ? Math.max(0, price) : 0,
            qty: 1,
            category: String(product.category ?? "").trim(),
            image: String(product.image ?? "").trim()
        });
    }

    saveCart(cart);
}

function setQty(code, qty) {
    const itemCode = String(code ?? "").trim();
    const numQty = Math.floor(Number(qty));

    if (!Number.isFinite(numQty) || numQty <= 0) {
        removeFromCart(itemCode);
        return;
    }

    const cart = getCart();
    const item = cart.find(i => i.code === itemCode);
    if (!item) return;

    item.qty = Math.min(Math.max(numQty, 1), MAX_QTY);
    saveCart(cart);
}

function removeFromCart(code) {
    const itemCode = String(code ?? "").trim();
    saveCart(getCart().filter(i => i.code !== itemCode));
}

function clearCart() {
    saveCart([]);
}

/* ==================== 4. ИТОГИ ==================== */

function getTotals(cart = getCart()) {
    let count = 0;
    let total = 0;

    for (const item of cart) {
        const qty = Math.max(0, Math.floor(toFiniteNumber(item?.qty, 0)));
        const price = Math.max(0, toFiniteNumber(item?.price, 0));

        count += qty;
        total += qty * price;
    }

    return { count, total };
}

/* ==================== 5. СЧЁТЧИК В КНОПКЕ ==================== */

function updateCartBadge() {
    const badges = document.querySelectorAll(".cart-badge");
    if (!badges.length) return;

    const { count } = getTotals();

    badges.forEach(badge => {
        badge.textContent = String(count);
        badge.hidden = count === 0;
    });
}

document.addEventListener("DOMContentLoaded", updateCartBadge);
window.addEventListener("cart:updated", updateCartBadge);
window.addEventListener("storage", event => {
    if (event.key === CART_KEY) {
        updateCartBadge();
    }
});