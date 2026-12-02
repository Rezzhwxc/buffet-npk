const ENDPOINTS = {
    newCaptcha: `${API_BASE}/captcha/new`,
    // Шаг 1: ID + почта + капча. Сервер сам проверяет капчу и отправляет письмо с кодом
    requestCode: `${API_BASE}/auth/request-code`,
    // Повторная отправка письма (сервер сам ограничивает частоту)
    resendCode: `${API_BASE}/auth/resend-code`,
    // Шаг 2: введённый код. Сравнение кода происходит только на сервере
    verifyCode: `${API_BASE}/auth/verify-code`,
    menu: `${API_BASE}/menu`
};

const CODE_LENGTH = 6;
const RESEND_SECONDS = 60;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^\d+$/;

let allProducts = [];
let activeCategory = "Все";
let currentCaptchaId = "";

// Данные, с которыми прошли первый шаг (нужны на втором)
let pendingId = "";
let pendingEmail = "";
let resendTimerId = null;

function showEmployeeId(id) {
    document.querySelectorAll(".menu-user-id").forEach(el => {
        el.textContent = `ID: ${id}`;
    });

    updateAuthInterface(true);
}

function updateAuthInterface(isAuthorized) {
    const loginBtns = [
        document.getElementById("loginBtn"),
        document.getElementById("mobileLoginBtn")
    ].filter(Boolean);

    const logoutBtns = [
        document.getElementById("logoutBtn"),
        document.getElementById("mobileLogoutBtn")
    ].filter(Boolean);

    loginBtns.forEach(btn => { btn.hidden = isAuthorized; });
    logoutBtns.forEach(btn => { btn.hidden = !isAuthorized; });

    if (!isAuthorized) {
        document.querySelectorAll(".menu-user-id").forEach(el => {
            el.textContent = "ID: Не авторизован";
        });
    }
}

function logoutEmployee() {
    clearEmployeeId();
    updateAuthInterface(false);

    openAuthModal();
}

/* ========================================
   ОКНА АВТОРИЗАЦИИ
======================================== */

// Открыть первое окно (ID + почта + капча) с чистыми полями
function openAuthModal() {
    const authOverlay = document.getElementById("authOverlay");
    const codeOverlay = document.getElementById("codeOverlay");

    ["authInput", "authEmail", "captchaInput"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });

    clearAuthError();
    stopResendTimer();

    if (codeOverlay) codeOverlay.classList.add("hidden");
    if (authOverlay) authOverlay.classList.remove("hidden");

    updateAuthBtn();
    loadCaptcha();
    document.getElementById("authInput")?.focus();
}

// Закрытие любого окна авторизации
function closeModal() {
    const authOverlay = document.getElementById("authOverlay");
    const codeOverlay = document.getElementById("codeOverlay");

    if (authOverlay) authOverlay.classList.add("hidden");
    if (codeOverlay) codeOverlay.classList.add("hidden");

    stopResendTimer();
}

// Кнопка отправки активна только когда всё заполнено (включая капчу)
function updateAuthBtn() {
    const authBtn = document.getElementById("authBtn");
    if (!authBtn) return;

    const id = document.getElementById("authInput")?.value.trim() ?? "";
    const email = document.getElementById("authEmail")?.value.trim() ?? "";
    const captcha = document.getElementById("captchaInput")?.value.trim() ?? "";

    authBtn.disabled = !(
        ID_RE.test(id) &&
        EMAIL_RE.test(email) &&
        currentCaptchaId &&
        captcha.length > 0
    );
}

function showAuthError(message, focusTarget = "authInput") {
    const authError = document.getElementById("authError");
    const targetInput = document.getElementById(focusTarget)
        || document.getElementById("authInput");

    if (authError) {
        authError.textContent = message;
    } else {
        alert(message);
    }

    if (targetInput) {
        targetInput.classList.remove("input-error");
        void targetInput.offsetWidth;
        targetInput.classList.add("input-error");
        targetInput.focus();
        targetInput.select();
    }
}

function clearAuthError() {
    const authError = document.getElementById("authError");

    if (authError) authError.textContent = "";

    ["authInput", "authEmail", "captchaInput"].forEach(id => {
        document.getElementById(id)?.classList.remove("input-error");
    });
}

async function loadCaptcha() {
    const imgEl = document.getElementById("captchaImage");
    const captchaInput = document.getElementById("captchaInput");

    currentCaptchaId = "";

    if (captchaInput) {
        captchaInput.value = "";
    }

    updateAuthBtn();

    try {
        const res = await fetch(ENDPOINTS.newCaptcha, {
            method: "GET",
            headers: { "Accept": "application/json" }
        });

        if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
        }

        const data = await res.json();

        if (!data.captchaId || !data.image) {
            throw new Error("Некорректный ответ капчи");
        }

        currentCaptchaId = data.captchaId;

        if (imgEl) {
            imgEl.src = data.image;
        }

        updateAuthBtn();
    } catch (error) {
        console.error("Ошибка загрузки капчи:", error);
        showAuthError("Не удалось загрузить капчу. Нажмите ↻");
    }
}

/* ---------- Шаг 1: ID + почта + капча -> запрос кода ---------- */
async function requestCode() {
    const authBtn = document.getElementById("authBtn");

    const employeeId = document.getElementById("authInput")?.value.trim();
    const email = document.getElementById("authEmail")?.value.trim();
    const captchaCode = document.getElementById("captchaInput")?.value.trim();

    // Без капчи данные не отправляются
    if (authBtn?.disabled) return;

    if (!employeeId || !ID_RE.test(employeeId)) {
        showAuthError("ID состоит только из цифр", "authInput");
        return;
    }

    if (!EMAIL_RE.test(email || "")) {
        showAuthError("Введите корректную почту", "authEmail");
        return;
    }

    if (!currentCaptchaId || !captchaCode) {
        showAuthError("Введите код с картинки", "captchaInput");
        return;
    }

    try {
        if (authBtn) {
            authBtn.disabled = true;
            authBtn.textContent = "Проверка...";
        }

        const response = await fetch(ENDPOINTS.requestCode, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify({
                id: employeeId,
                email,
                captchaId: currentCaptchaId,
                captchaCode
            })
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.sent !== true) {
            // Капча неверная или устарела — новая картинка, дальше не идём
            if (data.captchaInvalid) {
                await loadCaptcha();
            }

            showAuthError(
                data.error || "Ошибка проверки. Попробуйте снова",
                data.captchaInvalid ? "captchaInput" : "authInput"
            );
            return;
        }

        pendingId = employeeId;
        pendingEmail = email;
        clearAuthError();
        openCodeModal();
    } catch (error) {
        console.error("Ошибка запроса кода:", error);

        await loadCaptcha();
        showAuthError("Нет связи с сервером. Попробуйте снова", "authInput");
    } finally {
        if (authBtn) {
            authBtn.textContent = "Отправить код";
        }
        updateAuthBtn();
    }
}

/* ---------- Шаг 2: код из письма ---------- */
function getCodeCells() {
    return [...document.querySelectorAll("#codeBoxes input")];
}

function getEnteredCode() {
    return getCodeCells().map(c => c.value).join("");
}

function updateCodeBtn() {
    const codeBtn = document.getElementById("codeBtn");
    if (codeBtn) codeBtn.disabled = getEnteredCode().length < CODE_LENGTH;
}

function clearCodeError() {
    const err = document.getElementById("codeError");
    if (err) err.textContent = "";
    getCodeCells().forEach(c => c.classList.remove("input-error"));
}

function showCodeError(message) {
    const err = document.getElementById("codeError");
    if (err) err.textContent = message;

    getCodeCells().forEach(c => {
        c.classList.remove("input-error");
        void c.offsetWidth;
        c.classList.add("input-error");
    });
}

function openCodeModal() {
    const authOverlay = document.getElementById("authOverlay");
    const codeOverlay = document.getElementById("codeOverlay");
    const shown = document.getElementById("codeEmailShown");

    if (shown) shown.textContent = pendingEmail;

    getCodeCells().forEach(c => { c.value = ""; });
    clearCodeError();
    updateCodeBtn();

    if (authOverlay) authOverlay.classList.add("hidden");
    if (codeOverlay) codeOverlay.classList.remove("hidden");

    getCodeCells()[0]?.focus();
    startResendTimer();
}

function stopResendTimer() {
    clearInterval(resendTimerId);
    resendTimerId = null;
}

function startResendTimer(seconds = RESEND_SECONDS) {
    const btn = document.getElementById("resendBtn");
    const label = document.getElementById("resendTimer");

    stopResendTimer();
    if (btn) btn.disabled = true;

    let left = seconds;

    const tick = () => {
        if (label) label.textContent = left > 0 ? `(${left} с)` : "";

        if (left <= 0) {
            stopResendTimer();
            if (btn) btn.disabled = false;
            return;
        }

        left--;
    };

    tick();
    resendTimerId = setInterval(tick, 1000);
}

async function resendCode() {
    const btn = document.getElementById("resendBtn");
    if (btn?.disabled) return;

    try {
        if (btn) btn.disabled = true;

        const response = await fetch(ENDPOINTS.resendCode, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify({ id: pendingId, email: pendingEmail })
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
            showCodeError(data.error || "Не удалось отправить код повторно");
            if (btn) btn.disabled = false;
            return;
        }

        clearCodeError();
        startResendTimer();
    } catch (error) {
        console.error("Ошибка повторной отправки:", error);
        showCodeError("Нет связи с сервером. Попробуйте снова");
        if (btn) btn.disabled = false;
    }
}

async function verifyCode() {
    const codeBtn = document.getElementById("codeBtn");
    const code = getEnteredCode();

    if (codeBtn?.disabled || code.length < CODE_LENGTH) return;

    try {
        codeBtn.disabled = true;
        codeBtn.textContent = "Проверка...";

        // Код только отправляется на сервер, сравнивает его сервер
        const response = await fetch(ENDPOINTS.verifyCode, {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
            },
            body: JSON.stringify({ id: pendingId, email: pendingEmail, code })
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.verified !== true) {
            showCodeError(data.error || "Неверный код");
            getCodeCells().forEach(c => { c.value = ""; });
            getCodeCells()[0]?.focus();
            return;
        }

        showEmployeeId(pendingId);
        saveEmployeeId(pendingId);
        closeModal();
    } catch (error) {
        console.error("Ошибка проверки кода:", error);
        showCodeError("Нет связи с сервером. Попробуйте снова");
    } finally {
        if (codeBtn) codeBtn.textContent = "Подтвердить";
        updateCodeBtn();
    }
}

function initCodeBoxes() {
    const cells = getCodeCells();

    cells.forEach((cell, i) => {
        cell.addEventListener("input", () => {
            cell.value = cell.value.replace(/\D/g, "").slice(0, 1);
            clearCodeError();

            if (cell.value && cells[i + 1]) cells[i + 1].focus();

            updateCodeBtn();
        });

        cell.addEventListener("keydown", event => {
            if (event.key === "Backspace" && !cell.value && cells[i - 1]) {
                cells[i - 1].focus();
            }
        });

        // Вставка кода целиком
        cell.addEventListener("paste", event => {
            event.preventDefault();

            const text = (event.clipboardData?.getData("text") || "")
                .replace(/\D/g, "")
                .slice(0, CODE_LENGTH);

            [...text].forEach((digit, k) => {
                if (cells[k]) cells[k].value = digit;
            });

            cells[Math.min(text.length, CODE_LENGTH - 1)]?.focus();
            clearCodeError();
            updateCodeBtn();
        });
    });
}

// Обновление бейджа корзины
function updateCartBadge() {
    const cartLink = document.querySelector(".cart-link");
    if (!cartLink) return;

    const badge = cartLink.querySelector(".cart-badge");
    if (!badge) return;

    const { count } = getTotals();

    badge.textContent = count;
    badge.hidden = count === 0;
}

// Обновление интерфейса при изменении корзины
window.addEventListener("cart:updated", () => {
    updateCartBadge();

    if (allProducts.length && typeof applySearch === "function") {
        applySearch();
    }
});

function getFilteredByCategory(products) {
    if (!activeCategory || normalizeText(activeCategory) === "все") {
        return products;
    }

    const target = normalizeText(activeCategory);

    return products.filter(product =>
        normalizeText(product.category) === target
    );
}

// Категории
function initCategoryTabs() {
    const tabs = document.querySelectorAll(".menu-tabs li");

    if (!tabs.length) return;

    tabs.forEach((tab, index) => {
        if (index === 0) {
            tab.classList.add("active");
        }

        tab.addEventListener("click", () => {
            tabs.forEach(t => t.classList.remove("active"));

            tab.classList.add("active");
            activeCategory = tab.textContent.trim();

            if (typeof applySearch === "function") {
                applySearch();
            } else {
                renderMenu(getFilteredByCategory(allProducts));
            }
        });
    });
}

// Загрузка меню
async function loadMenu() {
    const cardsGrid = document.querySelector(".cards-grid");

    if (!cardsGrid) return;

    cardsGrid.innerHTML = "<p>Загрузка меню...</p>";

    try {
        const response = await fetch(ENDPOINTS.menu, {
            method: "GET",
            headers: { "Accept": "application/json" }
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const products = await response.json();

        if (!Array.isArray(products)) {
            throw new Error("Некорректный формат ответа API");
        }

        allProducts = products;

        if (typeof applySearch === "function") {
            applySearch();
        } else {
            renderMenu(getFilteredByCategory(products));
        }

        updateCartBadge();

    } catch (error) {
        console.error("Ошибка загрузки меню:", error);
        cardsGrid.innerHTML = "<p>Не удалось загрузить меню.</p>";
    }
}

// Изображение товара
function createProductImage(product) {
    const imageContainer = document.createElement("div");
    imageContainer.className = "card-image";

    const imageUrl = typeof product.image === "string"
        ? product.image.trim()
        : "";

    const fallback = document.createElement("span");
    fallback.textContent = "Фото скоро";

    if (!imageUrl) {
        imageContainer.appendChild(fallback);
        return imageContainer;
    }

    const img = document.createElement("img");

    img.src = imageUrl;
    img.alt = product.name ?? "Товар";
    img.loading = "lazy";

    img.addEventListener("error", () => {
        img.remove();
        imageContainer.appendChild(fallback);
    }, { once: true });

    imageContainer.appendChild(img);

    return imageContainer;
}

// Создание управления количеством
function createProductControls(product) {
    const wrapper = document.createElement("div");
    wrapper.className = "card-controls";

    const code = String(product.code ?? "");

    const cartItem = getCart().find(item => item.code === code);
    const qty = cartItem ? cartItem.qty : 0;

    if (qty === 0) {
        const button = document.createElement("button");

        button.type = "button";
        button.className = "card-btn";
        button.textContent = "В корзину";
        button.dataset.action = "add";
        button.dataset.code = code;

        wrapper.appendChild(button);

        return wrapper;
    }

    const counter = document.createElement("div");
    counter.className = "card-quantity-counter";

    const minus = document.createElement("button");
    minus.type = "button";
    minus.className = "card-counter-btn";
    minus.textContent = "−";
    minus.dataset.action = "minus";
    minus.dataset.code = code;
    minus.setAttribute("aria-label", "Уменьшить количество");

    const value = document.createElement("span");
    value.className = "card-counter-value";
    value.textContent = qty;

    const plus = document.createElement("button");
    plus.type = "button";
    plus.className = "card-counter-btn";
    plus.textContent = "+";
    plus.dataset.action = "plus";
    plus.dataset.code = code;
    plus.setAttribute("aria-label", "Увеличить количество");

    if (qty >= MAX_QTY) {
        plus.disabled = true;
    }

    counter.append(minus, value, plus);
    wrapper.appendChild(counter);

    return wrapper;
}

// Обработка кнопок карточек
function initProductControls() {
    const cardsGrid = document.querySelector(".cards-grid");

    if (!cardsGrid || cardsGrid.dataset.controlsBound) return;

    cardsGrid.dataset.controlsBound = "true";

    cardsGrid.addEventListener("click", event => {
        const button = event.target.closest("[data-action]");

        if (!button) return;

        const code = button.dataset.code;
        const action = button.dataset.action;

        if (!code) return;

        const product = allProducts.find(
            item => String(item.code ?? "") === code
        );

        if (!product) return;

        const cartItem = getCart().find(item => item.code === code);

        if (action === "add") {
            addToCart(product);
        } else if (action === "plus" && cartItem) {
            setQty(code, cartItem.qty + 1);
        } else if (action === "minus" && cartItem) {
            setQty(code, cartItem.qty - 1);
        }
    });
}

// Отрисовка меню
function renderMenu(products, emptyText = "Пока нет доступных товаров.") {
    const cardsGrid = document.querySelector(".cards-grid");

    if (!cardsGrid) return;

    initProductControls();

    cardsGrid.innerHTML = "";

    if (!products.length) {
        cardsGrid.innerHTML = `<p>${emptyText}</p>`;
        return;
    }

    products.forEach(product => {
        const card = document.createElement("div");
        card.className = "card";

        const imageContainer = createProductImage(product);

        const content = document.createElement("div");
        content.className = "card-content";

        const title = document.createElement("h3");
        title.className = "card-title";
        title.textContent = product.name ?? "Без названия";
        title.title = title.textContent;

        const price = document.createElement("p");
        price.className = "card-price";

        const numericPrice = Number(product.price);

        price.textContent = Number.isFinite(numericPrice)
            ? formatPrice(numericPrice)
            : "Цена не указана";

        const controls = createProductControls(product);

        content.append(title, price, controls);
        card.append(imageContainer, content);

        cardsGrid.appendChild(card);
    });
}

// Инициализация
document.addEventListener("DOMContentLoaded", () => {
    const authForm = document.getElementById("authForm");
    const authInput = document.getElementById("authInput");
    const authEmail = document.getElementById("authEmail");
    const captchaInput = document.getElementById("captchaInput");
    const refreshBtn = document.getElementById("refreshCaptchaBtn");
    const loginBtn = document.getElementById("loginBtn");
    const logoutBtn = document.getElementById("logoutBtn");
    const mobileLoginBtn = document.getElementById("mobileLoginBtn");
    const mobileLogoutBtn = document.getElementById("mobileLogoutBtn");
    const authOverlay = document.getElementById("authOverlay");
    const codeOverlay = document.getElementById("codeOverlay");
    const codeForm = document.getElementById("codeForm");
    const codeClose = document.getElementById("codeClose");
    const resendBtn = document.getElementById("resendBtn");

    const savedId = getEmployeeId();

    if (savedId) {
        showEmployeeId(savedId);
        closeModal();
    } else {
        updateAuthInterface(false);
        loadCaptcha();
    }

    updateCartBadge();

    // Обновление капчи
    refreshBtn?.addEventListener("click", () => {
        clearAuthError();
        loadCaptcha();
    });

    // Повторное открытие авторизации
    loginBtn?.addEventListener("click", openAuthModal);
    mobileLoginBtn?.addEventListener("click", openAuthModal);

    // Выход из аккаунта
    logoutBtn?.addEventListener("click", logoutEmployee);
    mobileLogoutBtn?.addEventListener("click", logoutEmployee);

    // Закрытие первого окна по клику вне окна
    authOverlay?.addEventListener("click", event => {
        if (event.target === authOverlay) {
            closeModal();
        }
    });

    // Закрытие по Escape
    document.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            closeModal();
        }
    });

    // Шаг 1
    authForm?.addEventListener("submit", event => {
        event.preventDefault();
        requestCode();
    });

    [authInput, authEmail, captchaInput].forEach(el => {
        el?.addEventListener("input", () => {
            clearAuthError();
            updateAuthBtn();
        });
    });

    // Шаг 2
    initCodeBoxes();

    codeForm?.addEventListener("submit", event => {
        event.preventDefault();
        verifyCode();
    });

    codeClose?.addEventListener("click", closeModal);
    resendBtn?.addEventListener("click", resendCode);

    if (authInput && !savedId) {
        authInput.focus();
    }

    updateAuthBtn();

    initCategoryTabs();
    initProductControls();
    loadMenu();
});