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

/* ==================== НАСТРОЙКИ ==================== */

const CART_KEY = "cart";
const MAX_QTY = 99;

/* ==================== ХРАНИЛИЩЕ ==================== */

function getCart() {
    try {
        const cart = JSON.parse(localStorage.getItem(CART_KEY));
        return Array.isArray(cart) ? cart : [];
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

/* ==================== ОПЕРАЦИИ ==================== */

function addToCart(product) {
    const code = String(product.code ?? "");
    if (!code) return;

    const cart = getCart();
    const item = cart.find(i => i.code === code);

    if (item) {
        item.qty = Math.min(item.qty + 1, MAX_QTY);

        // Дозаполняем данные, если товар попал в корзину раньше без них.
        if (!item.category && product.category) {
            item.category = product.category;
        }
        if (!item.image && product.image) {
            item.image = product.image;
        }
    } else {
        cart.push({
            code,
            name: product.name ?? "Без названия",
            price: Number(product.price) || 0,
            qty: 1,
            category: String(product.category ?? "").trim(),
            image: String(product.image ?? "").trim()
        });
    }

    saveCart(cart);
}

function setQty(code, qty) {
    const numQty = Math.floor(Number(qty));

    if (!Number.isFinite(numQty) || numQty <= 0) {
        removeFromCart(code);
        return;
    }

    const cart = getCart();
    const item = cart.find(i => i.code === code);
    if (!item) return;

    item.qty = Math.min(Math.max(numQty, 1), MAX_QTY);
    saveCart(cart);
}

function removeFromCart(code) {
    saveCart(getCart().filter(i => i.code !== code));
}

function clearCart() {
    saveCart([]);
}

/* ==================== ИТОГИ ==================== */

function getTotals(cart = getCart()) {
    let count = 0;
    let total = 0;

    for (const item of cart) {
        const qty = Number(item.qty) || 0;
        count += qty;
        total += qty * (Number(item.price) || 0);
    }

    return { count, total };
}

/* ==================== СЧЁТЧИК В КНОПКЕ ==================== */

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