/**
 * Корзина: хранение в localStorage и операции с товарами.
 * Используется на страницах меню и корзины.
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
    } else {
        cart.push({
            code,
            name: product.name ?? "Без названия",
            price: Number(product.price) || 0,
            qty: 1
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
    return cart.reduce(
        (acc, i) => ({
            count: acc.count + i.qty,
            total: acc.total + i.qty * i.price
        }),
        { count: 0, total: 0 }
    );
}

/* ==================== СЧЁТЧИК В КНОПКЕ ==================== */

function updateCartBadge() {
    const badges = document.querySelectorAll(".cart-badge");
    if (!badges.length) return;

    const { count } = getTotals();

    badges.forEach(badge => {
        badge.textContent = String(count);
        badge.hidden = false;
    });
}

document.addEventListener("DOMContentLoaded", updateCartBadge);
window.addEventListener("cart:updated", updateCartBadge);
window.addEventListener("storage", event => {
    if (event.key === CART_KEY) {
        updateCartBadge();
    }
});