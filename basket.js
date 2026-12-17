/**
 * Корзина: товары, оформление заказа, выбор кабинета и чек.
 * Порядок разделов:
 * 1. Настройки и элементы
 * 2. Утилиты
 * 3. Модальное подтверждение
 * 4. Отрисовка корзины
 * 5. Чек
 * 6. Оформление заказа
 * 7. Выбор кабинета
 * 8. Запуск
 */

/* ==================== 1. НАСТРОЙКИ И ЭЛЕМЕНТЫ ==================== */

const ENDPOINTS = {
    createOrder: `${API_BASE}/orders`,
    locations: `${API_BASE}/locations`,
    menu: `${API_BASE}/menu`,
    image: `${API_BASE}/image`
};

const MAX_COMMENT_LENGTH = 200;

const itemsList = document.querySelector(".cart-items-list");
const totalEl = document.querySelector(".order-total-price");
const countEl = document.querySelector(".cart-count-value");
const clearBtn = document.querySelector(".clear-cart");
const checkoutForm = document.querySelector(".checkout-form");
const checkoutBtn = document.querySelector(".checkout-button");
const locationSelect = document.getElementById("delivery-location");
const commentInput = document.getElementById("orderComment");
const commentCounter = document.getElementById("orderCommentCounter");

const receiptOverlay = document.getElementById("receiptOverlay");
const receipt = receiptOverlay?.querySelector(".receipt");

const confirmOverlay = document.getElementById("confirmOverlay");
const confirmTitleEl = document.getElementById("confirmTitle");
const confirmTextEl = document.getElementById("confirmText");
const confirmOkBtn = document.getElementById("confirmOk");
const confirmCancelBtn = document.getElementById("confirmCancel");

let confirmResolve = null;
let lastFocused = null;

/* ==================== 2. УТИЛИТЫ ==================== */

function sanitizeSingleLine(value) {
    return String(value ?? "")
        .replace(/[\x00-\x1F\x7F]+/g, " ")
        .trim();
}

function getProductImageUrl(item) {
    const code = sanitizeSingleLine(item?.code);
    const hasImage = item?.hasImage === true
        || (item?.hasImage === undefined
            && typeof item?.image === "string"
            && item.image.trim() !== "");

    if (code && hasImage) {
        return `${ENDPOINTS.image}?code=${encodeURIComponent(code)}`;
    }

    return "/img/image.png";
}

function updateCommentCounter() {
    if (!commentInput || !commentCounter) return;
    const len = commentInput.value.length;
    commentCounter.textContent = `${len} / ${MAX_COMMENT_LENGTH}`;
}

/* ==================== 3. МОДАЛЬНОЕ ПОДТВЕРЖДЕНИЕ ==================== */

function lockScroll() {
    document.body.style.overflow = "hidden";
}

function unlockScroll() {
    if (!confirmResolve && receiptOverlay?.hidden !== false) {
        document.body.style.overflow = "";
    }
}

function closeConfirm(result) {
    if (!confirmResolve) return;

    confirmOverlay.hidden = true;

    const resolve = confirmResolve;
    confirmResolve = null;

    unlockScroll();
    lastFocused?.focus?.();

    resolve(result);
}

function showConfirm({
    title,
    text = "",
    confirmText = "ОК",
    cancelText = "Отмена",
    danger = false
}) {
    if (confirmResolve) closeConfirm(false);

    return new Promise(resolve => {
        confirmResolve = resolve;
        lastFocused = document.activeElement;

        confirmTitleEl.textContent = title;
        confirmTextEl.textContent = text;
        confirmOkBtn.textContent = confirmText;

        confirmOkBtn.classList.toggle("modal-btn-danger", danger);
        confirmCancelBtn.hidden = cancelText === null;

        if (cancelText !== null) {
            confirmCancelBtn.textContent = cancelText;
        }

        confirmOverlay.hidden = false;
        lockScroll();

        (cancelText !== null && danger
            ? confirmCancelBtn
            : confirmOkBtn
        ).focus();
    });
}

confirmOkBtn?.addEventListener("click", () => closeConfirm(true));
confirmCancelBtn?.addEventListener("click", () => closeConfirm(false));

confirmOverlay?.addEventListener("click", event => {
    if (event.target === confirmOverlay) {
        closeConfirm(false);
    }
});

document.addEventListener("keydown", event => {
    if (confirmResolve) {
        if (event.key === "Escape") {
            closeConfirm(false);
            return;
        }

        if (event.key === "Tab") {
            const buttons = [
                confirmCancelBtn,
                confirmOkBtn
            ].filter(button => button && !button.hidden);

            const first = buttons[0];
            const last = buttons[buttons.length - 1];

            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (
                !event.shiftKey &&
                document.activeElement === last
            ) {
                event.preventDefault();
                first.focus();
            }
        }
    }

    if (
        event.key === "Escape" &&
        receiptOverlay &&
        !receiptOverlay.hidden
    ) {
        closeReceipt();
    }
});

/* ==================== 4. ОТРИСОВКА КОРЗИНЫ ==================== */

function createItem(item) {
    const article = document.createElement("article");

    article.className = "basket-item";
    article.dataset.code = item.code;

    // Все подставляемые в разметку значения экранируем или приводим к числу.
    const name = escapeHtml(item.name);
    const imageSrc = escapeHtml(getProductImageUrl(item));
    const category = String(item.category ?? "").trim();
    const categoryMarkup = category
        ? `<span class="basket-item-category">${escapeHtml(category)}</span>`
        : "";

    const qty = Math.min(Math.max(Math.floor(toFiniteNumber(item.qty, 1)), 1), MAX_QTY);
    const price = Math.max(0, toFiniteNumber(item.price, 0));
    const totalPrice = formatPrice(price * qty);
    const unitPrice = formatPrice(price);

    article.innerHTML = `
        <img
            src="${imageSrc}"
            alt="${name}"
            class="basket-item-image"
            decoding="async"
        >

        <div class="basket-item-info">
            ${categoryMarkup}
            <h3 class="basket-item-title">${name}</h3>
            <p class="basket-item-unit-label">Цена за шт.</p>
        </div>

        <div class="quantity-counter" aria-label="Количество товара">
            <button
                type="button"
                class="counter-btn minus"
                aria-label="Уменьшить количество"
            >−</button>

            <input
                type="number"
                class="counter-input"
                value="${qty}"
                min="1"
                max="${MAX_QTY}"
                aria-label="Количество: ${name}"
            >

            <button
                type="button"
                class="counter-btn plus"
                aria-label="Увеличить количество"
            >+</button>
        </div>

        <div class="basket-item-details">
            <button
                type="button"
                class="remove-item"
                aria-label="Удалить ${name} из корзины"
            >
                <svg
                    class="remove-item-icon"
                    width="18"
                    height="18"
                    viewBox="0 0 18 18"
                    fill="none"
                    aria-hidden="true"
                >
                    <circle cx="9" cy="9" r="7.4" stroke="currentColor" stroke-width="1.2"/>
                    <path d="M6.6 6.6L11.4 11.4M11.4 6.6L6.6 11.4" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>
                </svg>
            </button>

            <p class="basket-item-total">
                ${totalPrice}
            </p>

            ${qty > 1 ? `
                <p class="basket-item-unit-price">
                    ${unitPrice}
                </p>
            ` : ""}
        </div>
    `;

    const imageEl = article.querySelector(".basket-item-image");
    imageEl?.addEventListener("error", () => {
        if (!imageEl.src.endsWith("/img/image.png")) {
            imageEl.src = "/img/image.png";
        }
    }, { once: true });

    return article;
}

function render() {
    const cart = getCart();
    const { count, total } = getTotals(cart);

    if (!itemsList) return;

    itemsList.innerHTML = "";

    if (cart.length === 0) {
        const empty = document.createElement("p");
        empty.className = "cart-empty";
        empty.textContent = "Корзина пуста";
        itemsList.appendChild(empty);
    } else {
        cart.forEach(item => {
            itemsList.appendChild(createItem(item));
        });
    }

    if (totalEl) totalEl.textContent = formatPrice(total);
    if (countEl) countEl.textContent = `${count} шт.`;

    if (checkoutBtn) checkoutBtn.disabled = cart.length === 0;
    if (clearBtn) clearBtn.disabled = cart.length === 0;
}

itemsList?.addEventListener("click", event => {
    const itemEl = event.target.closest(".basket-item");
    if (!itemEl) return;

    const code = itemEl.dataset.code;
    const item = getCart().find(i => i.code === code);
    if (!item) return;

    if (event.target.closest(".plus")) {
        setQty(code, item.qty + 1);
    } else if (event.target.closest(".minus")) {
        setQty(code, item.qty - 1);
    } else if (event.target.closest(".remove-item")) {
        removeFromCart(code);
    } else {
        return;
    }

    render();
});

itemsList?.addEventListener("change", event => {
    if (!event.target.matches(".counter-input")) return;

    const itemEl = event.target.closest(".basket-item");
    if (!itemEl) return;

    const parsed = Number(event.target.value);
    setQty(itemEl.dataset.code, Number.isFinite(parsed) && parsed > 0 ? parsed : 1);

    render();
});

clearBtn?.addEventListener("click", async () => {
    if (getCart().length === 0) return;

    const ok = await showConfirm({
        title: "Очистить корзину?",
        text: "Все товары будут удалены из корзины.",
        confirmText: "Очистить",
        cancelText: "Отмена",
        danger: true
    });

    if (ok) {
        clearCart();
        render();
    }
});

commentInput?.addEventListener("input", updateCommentCounter);

/* ==================== 5. ЧЕК ==================== */

function closeReceipt() {
    if (!receiptOverlay || receiptOverlay.hidden) return;
    receiptOverlay.hidden = true;
    unlockScroll();
}

// Заполняет чек уже оформленного заказа и показывает его поверх страницы.
function showReceipt(order, orderNumber = "", comment = "") {
    if (!receipt || !receiptOverlay || !Array.isArray(order?.items)) return;

    const itemsBox = receipt.querySelector(".receipt-items");
    if (!itemsBox) return;

    itemsBox.innerHTML = "";

    const numberEl = receipt.querySelector(".receipt-number");
    const numberValueEl = receipt.querySelector(".receipt-number-value");
    if (numberEl && numberValueEl) {
        const number = String(orderNumber ?? "").trim();
        numberValueEl.textContent = number;
        numberEl.hidden = !number;
    }

    order.items.forEach(item => {
        const row = document.createElement("div");
        row.className = "receipt-item";

        const name = document.createElement("span");
        name.className = "receipt-item-name";
        name.textContent = `${item.name} × ${item.qty}`;

        const price = document.createElement("span");
        price.className = "receipt-item-price";
        price.textContent = formatPrice(
            Math.max(0, toFiniteNumber(item.price, 0)) *
            Math.max(0, toFiniteNumber(item.qty, 0))
        );

        row.append(name, price);
        itemsBox.appendChild(row);
    });

    const countValueEl = receipt.querySelector(".receipt-count-value");
    const totalPriceEl = receipt.querySelector(".receipt-total-price");
    if (countValueEl) countValueEl.textContent = `${order.count} шт.`;
    if (totalPriceEl) totalPriceEl.textContent = formatPrice(order.total);

    const commentBox = receipt.querySelector(".receipt-comment");
    const commentTextEl = receipt.querySelector(".receipt-comment-text");
    if (commentBox && commentTextEl) {
        const text = String(comment ?? "").trim();
        commentTextEl.textContent = text;
        commentBox.hidden = !text;
    }

    receiptOverlay.hidden = false;
    lockScroll();
    receipt.querySelector(".receipt-done-button")?.focus();
}

/* ==================== 6. ОФОРМЛЕНИЕ ЗАКАЗА ==================== */

let orderSubmitting = false;

checkoutForm?.addEventListener("submit", async event => {
    event.preventDefault();

    if (orderSubmitting) return;

    const cart = getCart();
    if (cart.length === 0) return;

    const location = sanitizeSingleLine(locationSelect?.value);
    if (!location) {
        document.getElementById("delivery-location-input")?.focus();
        return;
    }

    const comment = sanitizeSingleLine(commentInput?.value).slice(0, MAX_COMMENT_LENGTH);
    const { count, total } = getTotals(cart);

    const payload = {
        location,
        comment,
        items: cart.map(item => ({
            code: sanitizeSingleLine(item.code),
            qty: Math.min(Math.max(Math.floor(Number(item.qty)) || 1, 1), MAX_QTY)
        }))
    };

    orderSubmitting = true;
    if (checkoutBtn) checkoutBtn.disabled = true;
    const labelEl = checkoutBtn?.querySelector("span");
    const originalButtonText = labelEl?.textContent || "Заказать";
    if (labelEl) labelEl.textContent = "Отправка...";

    try {
        const { response, data: result } = await postJson(ENDPOINTS.createOrder, payload);

        if (response.status === 401) {
            await showConfirm({
                title: "Нужен вход",
                text: "Сессия входа истекла. Войдите по ID на странице меню.",
                confirmText: "Понятно",
                cancelText: null
            });
            return;
        }

        if (!response.ok || result.success === false) {
            throw new Error(result.error || result.message || "Ошибка при создании заказа в 1С");
        }

        const orderForReceipt = {
            items: cart.map(item => ({ ...item })),
            count,
            total
        };

        const orderNumber = result.orderNumber ?? result.orderId ?? "";
        showReceipt(orderForReceipt, orderNumber, comment);
        if (commentInput) {
            commentInput.value = "";
            updateCommentCounter();
        }
        clearCart();
        render();

    } catch (error) {
        console.error("Ошибка оформления заказа:", error);

        // Сетевая ошибка fetch приходит как TypeError с техническим текстом.
        const message = error instanceof TypeError
            ? "Проверьте соединение с сервером и попробуйте ещё раз."
            : (error?.message || "Проверьте соединение с сервером.");

        await showConfirm({
            title: "Не удалось оформить заказ",
            text: message,
            confirmText: "Закрыть",
            cancelText: null,
            danger: true
        });
    } finally {
        orderSubmitting = false;
        if (checkoutBtn) checkoutBtn.disabled = getCart().length === 0;
        if (labelEl) labelEl.textContent = originalButtonText;
    }
});

receiptOverlay?.addEventListener("click", event => {
    if (event.target === receiptOverlay) {
        closeReceipt();
    }
});

/* ==================== 7. ВЫБОР КАБИНЕТА ==================== */

function normalizeCabinetQuery(value) {
    return normalizeText(value)
        .replaceAll(".", "")
        .replace(/\s+/g, " ")
        .trim();
}

function getCabinetLabel(cabinet) {
    const code = String(cabinet.code ?? "").trim();
    const name = String(cabinet.name ?? "").trim();
    return name || code;
}

// Дополняет позиции корзины категорией и признаком наличия картинки из меню.
async function enrichCartItems() {
    const cart = getCart();
    if (!cart.some(item => !item.category || !item.image || item.hasImage === undefined)) return;

    try {
        const { response, data: products } = await getJson(ENDPOINTS.menu);

        if (!response.ok) return;

        if (!Array.isArray(products)) return;

        const byCode = new Map(
            products.map(product => [String(product.code ?? ""), product])
        );

        let changed = false;

        cart.forEach(item => {
            const product = byCode.get(String(item.code));
            if (!product) return;

            if (!item.category && product.category) {
                item.category = String(product.category).trim();
                changed = true;
            }

            const hasProductImage = typeof product.image === "string" && product.image.trim() !== "";
            if (item.hasImage !== hasProductImage) {
                item.hasImage = hasProductImage;
                changed = true;
            }

            const expectedUrl = hasProductImage
                ? `${ENDPOINTS.image}?code=${encodeURIComponent(String(item.code))}`
                : "/img/image.png";

            if (item.image !== expectedUrl) {
                item.image = expectedUrl;
                changed = true;
            }
        });

        if (changed) {
            saveCart(cart);
            render();
        }
    } catch (error) {
        console.warn("Не удалось дополнить данные корзины:", error);
    }
}

async function fetchCabinetsFromApi() {
    const { response, data } = await getJson(ENDPOINTS.locations);

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    if (!Array.isArray(data)) {
        throw new Error("Некорректный формат списка кабинетов");
    }

    return data
        .map(item => {
            if (typeof item === "string") {
                const val = sanitizeSingleLine(item);
                return val ? { code: val, name: val, territory: "" } : null;
            }
            const code = sanitizeSingleLine(item?.code ?? item?.Код);
            const name = sanitizeSingleLine(item?.name ?? item?.Наименование ?? code);
            const territory = sanitizeSingleLine(item?.territory ?? item?.Территория);
            if (!code && !name) return null;
            return {
                code: code || name,
                name: name || code,
                territory
            };
        })
        .filter(Boolean);
}

document.addEventListener("DOMContentLoaded", async () => {
    const visibleInput = document.getElementById("delivery-location-input");
    const hiddenInput = document.getElementById("delivery-location");
    const optionsList = document.getElementById("delivery-options-list");

    if (!visibleInput || !hiddenInput || !optionsList) return;

    let cabinets = [];
    let isLoadingCabinets = true;

    // Если фильтр оставил мало кабинетов — список сужается под них.
    const COMPACT_RESULTS_LIMIT = 8;

    function setOptionsOpen(isOpen) {
        optionsList.classList.toggle("active", isOpen);
        visibleInput.setAttribute("aria-expanded", String(isOpen));
    }

    function renderCabinetTiles(filterText = "") {
        optionsList.innerHTML = "";

        if (isLoadingCabinets && cabinets.length === 0) {
            optionsList.classList.add("is-compact");
            const li = document.createElement("li");
            li.className = "cabinet-empty";
            li.textContent = "Загрузка кабинетов...";
            optionsList.appendChild(li);
            return;
        }

        const normalizedFilter = normalizeCabinetQuery(filterText);
        const words = normalizedFilter ? normalizedFilter.split(" ") : [];

        const filtered = words.length === 0
            ? cabinets
            : cabinets.filter(cab => {
                const haystack = normalizeCabinetQuery(`${cab.code} ${cab.name} ${cab.territory}`);
                const compactHaystack = haystack.replace(/[\s/]/g, "");
                return words.every(word => {
                    const compactWord = word.replace(/[\s/]/g, "");
                    return haystack.includes(word) || (compactWord && compactHaystack.includes(compactWord));
                });
            });

        optionsList.classList.toggle("is-compact", filtered.length <= COMPACT_RESULTS_LIMIT);

        if (filtered.length === 0) {
            const li = document.createElement("li");
            li.className = "cabinet-empty";
            li.textContent = "Не найдено";
            optionsList.appendChild(li);
            return;
        }

        filtered.forEach(cab => {
            const li = document.createElement("li");
            li.className = "cabinet-tile";
            li.tabIndex = 0;
            li.setAttribute("role", "option");

            const label = getCabinetLabel(cab);
            li.textContent = label;
            li.title = cab.territory
                ? `${label} (${cab.code}) — ${cab.territory}`
                : (cab.name && cab.name !== cab.code ? `${cab.name} (${cab.code})` : label);

            const isSelected = Boolean(hiddenInput.value) && hiddenInput.value === cab.code;
            li.setAttribute("aria-selected", String(isSelected));

            if (isSelected) {
                li.classList.add("is-selected");
            }

            const selectCabinet = () => {
                visibleInput.value = sanitizeSingleLine(label);
                hiddenInput.value = sanitizeSingleLine(cab.code);
                visibleInput.focus({ preventScroll: true });
                setOptionsOpen(false);
            };

            li.addEventListener("click", selectCabinet);
            li.addEventListener("keydown", e => {
                if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectCabinet();
                }
            });

            optionsList.appendChild(li);
        });
    }

    visibleInput.addEventListener("focus", () => {
        renderCabinetTiles(visibleInput.value);
        setOptionsOpen(true);
    });

    visibleInput.addEventListener("input", e => {
        const text = e.target.value;
        const exactMatch = cabinets.find(
            c => normalizeCabinetQuery(c.code) === normalizeCabinetQuery(text)
                || normalizeCabinetQuery(c.name) === normalizeCabinetQuery(text)
        );
        hiddenInput.value = sanitizeSingleLine(exactMatch ? exactMatch.code : text);
        renderCabinetTiles(text);
        setOptionsOpen(true);
    });

    visibleInput.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            setOptionsOpen(false);
            return;
        }

        if (event.key === "ArrowDown") {
            const firstTile = optionsList.querySelector(".cabinet-tile");
            if (firstTile) {
                event.preventDefault();
                firstTile.focus();
            }
        }
    });

    optionsList.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            setOptionsOpen(false);
            visibleInput.focus({ preventScroll: true });
            return;
        }

        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

        const tiles = [...optionsList.querySelectorAll(".cabinet-tile")];
        if (!tiles.length) return;

        const currentIndex = tiles.indexOf(document.activeElement);
        const nextIndex = event.key === "ArrowDown"
            ? Math.min(currentIndex + 1, tiles.length - 1)
            : Math.max(currentIndex - 1, 0);

        event.preventDefault();

        if (nextIndex === 0 && event.key === "ArrowUp" && currentIndex <= 0) {
            visibleInput.focus({ preventScroll: true });
            return;
        }

        tiles[nextIndex].focus();
    });

    document.addEventListener("click", e => {
        if (!e.target.closest(".custom-select-wrapper")) {
            setOptionsOpen(false);
        }
    });

    try {
        cabinets = await fetchCabinetsFromApi();
    } catch (error) {
        console.error("Ошибка загрузки кабинетов:", error);
        cabinets = [
            { code: "225", name: "225", territory: "" },
            { code: "415", name: "415", territory: "" },
            { code: "110", name: "110", territory: "" }
        ];
    } finally {
        isLoadingCabinets = false;
        if (optionsList.classList.contains("active")) {
            renderCabinetTiles(visibleInput.value);
        }
    }
});

/* ==================== 8. ЗАПУСК ==================== */

updateCommentCounter();
render();
enrichCartItems();