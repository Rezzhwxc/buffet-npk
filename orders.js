/**
 * Страница истории заказов: карточки, товары, статусы и пустые состояния.
 * Порядок разделов:
 * 1. Настройки и элементы
 * 2. Даты, номера и статусы
 * 3. Карточка заказа
 * 4. Состояния и загрузка
 */

/* ==================== 1. НАСТРОЙКИ И ЭЛЕМЕНТЫ ==================== */

const ENDPOINTS = {
    ordersHistory: `${API_BASE}/orders/history`
};

const ordersListEl = document.querySelector(".orders-list");

/* ==================== 2. ДАТЫ, НОМЕРА И СТАТУСЫ ==================== */

function parseOrderDate(rawDate) {
    if (!rawDate) return null;
    const parsed = new Date(rawDate);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatOrderDate(rawDate) {
    const parsed = parseOrderDate(rawDate);
    if (!parsed) return rawDate ? String(rawDate) : "";

    return parsed.toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric"
    });
}

function formatOrderDateTime(rawDate) {
    const parsed = parseOrderDate(rawDate);
    if (!parsed) return rawDate ? String(rawDate) : "";

    return parsed.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit"
    });
}

function getOrderNumber(order) {
    const raw = String(order.orderNumber ?? order.orderId ?? "").trim();
    return raw.replace(/^0+(?=\d)/, "");
}

function getStatusText(order) {
    const raw = order.status
        ?? order.statusName
        ?? order.state
        ?? order["Статус"]
        ?? "";

    if (raw && typeof raw === "object") {
        return String(raw.name ?? raw.title ?? raw.value ?? "").trim();
    }

    return String(raw ?? "").trim();
}

// Статус приходит из базы, здесь только подбираем его визуальный вариант.
function getStatusVariant(status) {
    const value = normalizeText(status);

    if (!value) return "neutral";

    // Отменён / ошибка — кораллово-красный.
    if (
        value.includes("отмен") ||
        value.includes("отказ") ||
        value.includes("ошиб") ||
        value.includes("cancel") ||
        value.includes("error") ||
        value.includes("fail")
    ) {
        return "cancelled";
    }

    // Возврат / на уточнении — янтарный.
    if (
        value.includes("возврат") ||
        value.includes("возвращ") ||
        value.includes("уточн") ||
        value.includes("return") ||
        value.includes("refund")
    ) {
        return "return";
    }

    // В работе / готовится — синий. Проверяем раньше «готов»,
    // иначе «готовится» попадёт в «готов к выдаче».
    if (
        value.includes("готовит") ||
        value.includes("работ") ||
        value.includes("обработ") ||
        value.includes("progress") ||
        value.includes("process")
    ) {
        return "progress";
    }

    // Готов к выдаче / доставлен — голубой.
    if (
        value.includes("выдач") ||
        value.includes("достав") ||
        value.includes("готов") ||
        value.includes("ready")
    ) {
        return "ready";
    }

    // Выполнен / завершён — зелёный.
    if (
        value.includes("выполн") ||
        value.includes("заверш") ||
        value.includes("успешн") ||
        value.includes("complete") ||
        value.includes("done")
    ) {
        return "done";
    }

    // Новый / на рассмотрении — нейтральный серый.
    if (
        value.includes("нов") ||
        value.includes("создан") ||
        value.includes("рассмотр") ||
        value.includes("new") ||
        value.includes("created")
    ) {
        return "new";
    }

    return "neutral";
}

// Переносит товары из заказа в корзину и открывает её.
// Все позиции добавляются одной операцией, чтобы корзина сохранилась один раз.
function repeatOrder(order, button) {
    const items = Array.isArray(order.items) ? order.items : [];
    if (!items.length) return;

    button.disabled = true;

    const cart = getCart();
    let added = 0;

    items.forEach(item => {
        const code = String(item.code ?? "").trim();
        if (!code) return;

        const qtyToAdd = Math.min(
            Math.max(Math.floor(toFiniteNumber(item.qty, 1)), 1),
            MAX_QTY
        );
        const existing = cart.find(entry => entry.code === code);

        if (existing) {
            existing.qty = Math.min(existing.qty + qtyToAdd, MAX_QTY);

            if (!existing.category && item.category) {
                existing.category = String(item.category).trim();
            }
            if (!existing.image && item.image) {
                existing.image = String(item.image).trim();
            }
        } else {
            cart.push({
                code,
                name: String(item.name ?? "Товар"),
                price: Math.max(0, toFiniteNumber(item.price, 0)),
                qty: qtyToAdd,
                category: String(item.category ?? "").trim(),
                image: String(item.image ?? "").trim()
            });
        }

        added += 1;
    });

    if (added > 0) {
        saveCart(cart);
        window.location.href = "/pages/basket.html";
    } else {
        button.disabled = false;
    }
}

/* ==================== 3. КАРТОЧКА ЗАКАЗА ==================== */

// Сумма по строке заказа: берём готовое поле sum, если его нет — считаем сами.
function getItemSum(item) {
    if (item.sum !== undefined && item.sum !== null) {
        return Number(item.sum) || 0;
    }
    return (Number(item.price) || 0) * (Number(item.qty) || 0);
}

function createOrderCard(order) {
    const card = document.createElement("article");
    card.className = "order-card";

    const header = document.createElement("div");
    header.className = "order-card-header";

    const title = document.createElement("h2");
    title.className = "order-card-title";
    const orderNumber = getOrderNumber(order);
    title.textContent = orderNumber ? `Заказ № ${orderNumber}` : "Заказ";

    const date = document.createElement("span");
    date.className = "order-card-date";
    date.textContent = formatOrderDate(order.date);
    date.title = formatOrderDateTime(order.date);

    const statusText = getStatusText(order);

    const statusBadge = document.createElement("span");
    statusBadge.className = `order-status order-status--${getStatusVariant(statusText)}`;
    statusBadge.textContent = statusText || "Без статуса";

    const items = Array.isArray(order.items) ? order.items : [];

    const repeatButton = document.createElement("button");
    repeatButton.type = "button";
    repeatButton.className = "repeat-order";
    repeatButton.textContent = "Повторить заказ";
    repeatButton.disabled = items.length === 0;
    repeatButton.addEventListener("click", () => repeatOrder(order, repeatButton));

    header.append(title);

    if (date.textContent) {
        header.append(date);
    }

    header.append(statusBadge, repeatButton);

    const table = document.createElement("div");
    table.className = "order-table";

    const tableHeader = document.createElement("div");
    tableHeader.className = "order-table-header";
    ["Товары", "Количество", "Цена"].forEach(label => {
        const span = document.createElement("span");
        span.textContent = label;
        tableHeader.appendChild(span);
    });
    table.appendChild(tableHeader);

    items.forEach(item => {
        const row = document.createElement("div");
        row.className = "order-item";

        const nameSpan = document.createElement("span");
        nameSpan.textContent = item.name ?? item.code ?? "Товар";

        const qtySpan = document.createElement("span");
        qtySpan.textContent = `${item.qty ?? 0} шт`;

        const priceSpan = document.createElement("span");
        priceSpan.textContent = formatPrice(getItemSum(item));

        row.append(nameSpan, qtySpan, priceSpan);
        table.appendChild(row);
    });

    const footer = document.createElement("div");
    footer.className = "order-card-footer";

    const cabinet = document.createElement("span");
    cabinet.className = "order-cabinet";
    cabinet.textContent = order.cabinet
        ? `Кабинет ${order.cabinet}`
        : "Кабинет не указан";

    const total = document.createElement("div");
    total.className = "order-total";

    const totalLabel = document.createElement("span");
    totalLabel.className = "order-total-label";
    totalLabel.textContent = "Итого:";

    const computedTotal = items.reduce((sum, item) => sum + getItemSum(item), 0);

    const totalValue = document.createElement("strong");
    totalValue.className = "order-total-price";
    totalValue.textContent = formatPrice(order.total ?? computedTotal);

    total.append(totalLabel, totalValue);
    footer.append(cabinet, total);

    const commentText = String(order.comment ?? order.orderComment ?? "").trim();

    card.append(header, table);

    if (commentText) {
        const commentRow = document.createElement("div");
        commentRow.className = "order-card-comment";

        const commentLabel = document.createElement("span");
        commentLabel.className = "order-card-comment-label";
        commentLabel.textContent = "Комментарий:";

        const commentValue = document.createElement("span");
        commentValue.className = "order-card-comment-text";
        commentValue.textContent = commentText;

        commentRow.append(commentLabel, commentValue);
        card.append(commentRow);
    }

    card.append(footer);
    return card;
}

/* ==================== 4. СОСТОЯНИЯ И ЗАГРУЗКА ==================== */

const ORDERS_STATE_ICONS = {
    login: `
        <img class="orders-state-image" src="/img/user.png" alt="" width="64" height="64">
    `,
    empty: `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <path d="M5.6 8h12.8l-1 11.2a1.7 1.7 0 0 1-1.7 1.5H8.3a1.7 1.7 0 0 1-1.7-1.5L5.6 8Z"></path>
            <path d="M9 8V6.4a3 3 0 0 1 6 0V8"></path>
            <path d="M9.4 12.2h5.2"></path>
        </svg>
    `,
    error: `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="8.4"></circle>
            <path d="M12 7.8v4.8"></path>
            <circle cx="12" cy="16.1" r="0.9" fill="currentColor" stroke="none"></circle>
        </svg>
    `
};

function renderOrdersState({
    variant,
    title,
    text,
    actionLabel = "",
    actionHref = "",
    retry = false
}) {
    const safeVariant = ["login", "empty", "error", "loading"].includes(variant)
        ? variant
        : "empty";

    const action = retry
        ? `<button type="button" class="orders-state-action" data-orders-retry>${escapeHtml(actionLabel)}</button>`
        : actionLabel
            ? `<a class="orders-state-action" href="${escapeHtml(actionHref)}">${escapeHtml(actionLabel)}</a>`
            : "";

    const icon = safeVariant === "loading"
        ? `<span class="orders-state-spinner" aria-hidden="true"></span>`
        : ORDERS_STATE_ICONS[safeVariant];

    ordersListEl.innerHTML = `
        <section class="orders-state orders-state--${safeVariant}" aria-live="polite">
            <div class="orders-state-icon" aria-hidden="true">${icon}</div>
            <h2 class="orders-state-title">${escapeHtml(title)}</h2>
            <p class="orders-state-text">${escapeHtml(text)}</p>
            ${action}
        </section>
    `;

    ordersListEl
        .querySelector("[data-orders-retry]")
        ?.addEventListener("click", loadOrdersHistory);
}

let ordersLoading = false;

async function loadOrdersHistory() {
    if (!ordersListEl || ordersLoading) return;

    ordersLoading = true;

    renderOrdersState({
        variant: "loading",
        title: "Загружаем заказы",
        text: "Это займёт пару секунд."
    });

    try {
        const url = `${ENDPOINTS.ordersHistory}?limit=20`;
        const { response, data } = await getJson(url);

        if (response.status === 401) {
            renderOrdersState({
                variant: "login",
                title: "Войдите в аккаунт",
                text: "История заказов доступна после входа по ID.",
                actionLabel: "Войти по ID",
                actionHref: "/pages/index.html?login=1"
            });
            return;
        }

        if (!response.ok) {
            throw new Error(data?.error || data?.message || `HTTP ${response.status}`);
        }

        const orders = Array.isArray(data)
            ? data
            : (Array.isArray(data.orders) ? data.orders : null);

        if (!orders) {
            throw new Error("Некорректный формат истории заказов");
        }

        ordersListEl.innerHTML = "";

        if (orders.length === 0) {
            renderOrdersState({
                variant: "empty",
                title: "Заказов пока нет",
                text: "Когда вы оформите первый заказ, он появится здесь — с составом, статусом и суммой.",
                actionLabel: "Перейти в меню",
                actionHref: "/pages/index.html"
            });
            return;
        }

        orders.forEach(order => {
            ordersListEl.appendChild(createOrderCard(order));
        });

    } catch (error) {
        console.error("Ошибка загрузки истории заказов:", error);
        renderOrdersState({
            variant: "error",
            title: "Не удалось загрузить заказы",
            text: "Проверьте подключение к сети и попробуйте ещё раз.",
            actionLabel: "Повторить",
            retry: true
        });
    } finally {
        ordersLoading = false;
    }
}

document.addEventListener("DOMContentLoaded", loadOrdersHistory);
