/**
 * Главная страница: авторизация по ID и коду, меню, категории, карточки товаров.
 * Порядок разделов:
 * 1. Настройки и состояние
 * 2. Сессия и интерфейс пользователя
 * 3. Окна авторизации
 * 4. Шаг 1: отправка ID
 * 5. Шаг 2: код из письма
 * 6. Проверка серверной сессии
 * 7. Меню: категории и загрузка
 * 8. Карточки товаров
 * 9. Инициализация
 */

(() => {
    const ENDPOINTS = {
        newCaptcha: `${API_BASE}/captcha/new`,
        requestCode: `${API_BASE}/auth/request-code`,
        verifyCode: `${API_BASE}/auth/verify-code`,
        me: `${API_BASE}/auth/me`,
        logout: `${API_BASE}/auth/logout`,
        menu: `${API_BASE}/menu`,
        image: `${API_BASE}/image`
    };

    const CODE_LENGTH = 8;
    const RESEND_SECONDS = 60;
    const ID_RE = /^\d+$/;
    const ID_MAX_LENGTH = 10;
    const AUTH_BUTTON_TEXT = "Получить код на почту";
    const CODE_HINT = "Если такой сотрудник есть, код отправлен на его почту";
    const CODE_TIMEOUT_HINT = "1С отвечает дольше обычного. Если письмо ещё не пришло, подождите немного или запросите код повторно.";

    let allProducts = [];
    let activeCategory = "Все";
    let currentCaptchaId = "";
    let suppressMenuRender = false;

    window.allProducts = allProducts;
    let pendingId = "";
    let resendTimerId = null;
    let captchaLoading = false;
    let captchaRevealPending = false;
    let captchaRevealTimerId = null;
    let authCooldownUntil = 0;
    let authCooldownTimerId = null;

    /* ==================== 2. СЕССИЯ И ИНТЕРФЕЙС ПОЛЬЗОВАТЕЛЯ ==================== */

    function showEmployeeId(id) {
        const label = `ID: ${id}`;

        document.querySelectorAll(".menu-user-id").forEach(el => {
            el.textContent = label;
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
                el.textContent = "Войти по ID";
            });
        }
    }

    async function logoutEmployee() {
        try {
            const response = await fetch(ENDPOINTS.logout, {
                method: "POST",
                credentials: "same-origin"
            });

            if (!response.ok && response.status !== 401) {
                throw new Error(`HTTP ${response.status}`);
            }
        } catch (error) {
            console.error("Не удалось выйти:", error);
            return;
        }

        pendingId = "";

        updateAuthInterface(false);
        openAuthModal();
    }

    /* ==================== 3. ОКНА АВТОРИЗАЦИИ ==================== */

    function openAuthModal() {
        const authOverlay = document.getElementById("authOverlay");
        const codeOverlay = document.getElementById("codeOverlay");
        const authInput = document.getElementById("authInput");
        const hint = document.getElementById("authHint");

        ["authInput", "captchaInput"].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = "";
        });

        pendingId = "";
        clearAuthError();
        stopResendTimer();

        if (Date.now() < authCooldownUntil) {
            startAuthCooldown(
                Math.ceil((authCooldownUntil - Date.now()) / 1000)
            );
        } else if (hint) {
            hint.textContent = "Введите ID, чтобы продолжить";
        }

        if (codeOverlay) codeOverlay.classList.add("hidden");
        if (authOverlay) authOverlay.classList.remove("hidden");

        // hideCaptcha сбрасывает капчу и сама обновляет доступность кнопки.
        hideCaptcha();
        authInput?.focus();
    }

    function closeModal() {
        const authOverlay = document.getElementById("authOverlay");
        const codeOverlay = document.getElementById("codeOverlay");

        if (authOverlay) authOverlay.classList.add("hidden");
        if (codeOverlay) codeOverlay.classList.add("hidden");

        captchaRevealPending = false;
        clearCaptchaRevealTimer();
        stopResendTimer();
        stopAuthCooldown();
        pendingId = "";
    }

    function stopAuthCooldown() {
        clearInterval(authCooldownTimerId);
        authCooldownTimerId = null;
    }

    function startAuthCooldown(seconds = RESEND_SECONDS) {
        authCooldownUntil = Date.now() + seconds * 1000;
        stopAuthCooldown();

        const tick = () => {
            const left = Math.max(0, Math.ceil((authCooldownUntil - Date.now()) / 1000));
            const hint = document.getElementById("authHint");
            const authBtn = document.getElementById("authBtn");

            if (left > 0) {
                if (hint) hint.textContent = `Повторите запрос через ${left} с`;
                if (authBtn) authBtn.disabled = true;
                return;
            }

            authCooldownUntil = 0;
            stopAuthCooldown();

            if (hint) hint.textContent = "Введите ID, чтобы продолжить";
            updateAuthBtn();
        };

        tick();
        authCooldownTimerId = setInterval(tick, 1000);
    }

    function isCaptchaVisible() {
        const box = getCaptchaBox();
        return !!box && !box.hidden;
    }

    function updateAuthBtn() {
        const authBtn = document.getElementById("authBtn");
        if (!authBtn) return;

        const id = document.getElementById("authInput")?.value.trim() ?? "";
        const captcha = document.getElementById("captchaInput")?.value.trim() ?? "";
        const cooldown = Date.now() < authCooldownUntil;

        const captchaReady = !isCaptchaVisible()
            || (currentCaptchaId && captcha.length > 0);

        const idValid = ID_RE.test(id) && id.length <= ID_MAX_LENGTH && Number(id) > 0;

        authBtn.disabled = cooldown || !idValid || !captchaReady;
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

        ["authInput", "captchaInput"].forEach(id => {
            document.getElementById(id)?.classList.remove("input-error");
        });
    }

    function clearCaptchaRevealTimer() {
        if (captchaRevealTimerId !== null) {
            clearTimeout(captchaRevealTimerId);
            captchaRevealTimerId = null;
        }
    }

    function nudgeAuthButton() {
        const authBtn = document.getElementById("authBtn");
        if (!authBtn) return;

        authBtn.classList.remove("is-nudged");
        void authBtn.offsetWidth;
        authBtn.classList.add("is-nudged");

        authBtn.addEventListener("animationend", () => {
            authBtn.classList.remove("is-nudged");
        }, { once: true });
    }

    function getCaptchaBox() {
        return document.querySelector(".custom-captcha-box");
    }

    function hideCaptcha() {
        const box = getCaptchaBox();
        const hint = document.getElementById("authHint");
        const img = document.getElementById("captchaImage");
        const captchaInput = document.getElementById("captchaInput");

        captchaRevealPending = false;
        clearCaptchaRevealTimer();

        if (box) {
            box.hidden = true;
            box.classList.remove("is-revealed");
        }

        if (hint) {
            hint.textContent = "Введите ID, чтобы продолжить";
        }

        if (img) img.removeAttribute("src");
        if (captchaInput) captchaInput.value = "";

        currentCaptchaId = "";
        updateAuthBtn();
    }

    function showCaptcha() {
        const box = getCaptchaBox();
        const hint = document.getElementById("authHint");
        const captchaInput = document.getElementById("captchaInput");

        captchaRevealPending = false;
        clearCaptchaRevealTimer();

        if (box && box.hidden) {
            box.hidden = false;
            box.classList.remove("is-revealed");
            void box.offsetWidth;
            box.classList.add("is-revealed");
        }

        if (hint) {
            hint.textContent = "Сначала пройдите проверку CAPTCHA";
        }

        if (!currentCaptchaId && !captchaLoading) {
            loadCaptcha();
        }

        captchaInput?.focus();
    }

    async function loadCaptcha() {
        if (captchaLoading) return;

        const imgEl = document.getElementById("captchaImage");
        const captchaInput = document.getElementById("captchaInput");

        currentCaptchaId = "";

        if (captchaInput) {
            captchaInput.value = "";
        }

        updateAuthBtn();
        captchaLoading = true;

        try {
            const { response, data } = await getJson(ENDPOINTS.newCaptcha);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            if (!data?.captchaId || !data?.image) {
                throw new Error("Некорректный ответ капчи");
            }

            currentCaptchaId = data.captchaId;

            if (imgEl) {
                imgEl.src = data.image;
            }

            updateAuthBtn();
        } catch (error) {
            console.error("Ошибка загрузки капчи:", error);
            showAuthError("Не удалось загрузить капчу. Нажмите ↻", "captchaInput");
        } finally {
            captchaLoading = false;
        }
    }

    /* ==================== 4. ШАГ 1: ОТПРАВКА ID ==================== */

    async function requestCode() {
        const authBtn = document.getElementById("authBtn");
        const employeeId = document.getElementById("authInput")?.value.trim();
        const captchaCode = document.getElementById("captchaInput")?.value.trim();

        if (authBtn?.disabled || captchaRevealPending) return;

        if (!employeeId || !ID_RE.test(employeeId) || Number(employeeId) <= 0) {
            showAuthError("ID состоит только из цифр", "authInput");
            return;
        }

        if (employeeId.length > ID_MAX_LENGTH) {
            showAuthError("Слишком длинный ID", "authInput");
            return;
        }

        if (!isCaptchaVisible()) {
            const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

            if (reduceMotion) {
                showCaptcha();
            } else {
                captchaRevealPending = true;
                nudgeAuthButton();
                clearCaptchaRevealTimer();
                captchaRevealTimerId = window.setTimeout(() => {
                    captchaRevealTimerId = null;
                    showCaptcha();
                }, 200);
            }

            return;
        }

        if (!currentCaptchaId) {
            showAuthError("Подождите, капча загружается", "captchaInput");
            return;
        }

        if (!captchaCode) {
            showAuthError("Введите код с картинки", "captchaInput");
            return;
        }

        authBtn.disabled = true;
        authBtn.textContent = "Отправляем...";
        clearAuthError();

        try {
            const { response, data } = await postJson(ENDPOINTS.requestCode, {
                employeeId,
                captchaId: currentCaptchaId,
                captchaCode
            });

            if (!response.ok) {
                // Код уже отправлен — даём ввести его, не запрашивая новый.
                if (/код уже отправлен/i.test(data.error || "")) {
                    pendingId = employeeId;
                    openCodeModal(RESEND_SECONDS);
                    return;
                }

                if (response.status === 429) {
                    // Капча уже потрачена сервером — сразу готовим новую на время паузы.
                    await loadCaptcha();
                    showAuthError(data.error || "Слишком много попыток. Подождите", "authInput");
                    startAuthCooldown(RESEND_SECONDS);
                    return;
                }

                if (response.status === 504) {
                    // 1С могла отправить письмо с задержкой — даём сразу ввести код,
                    // если оно придёт чуть позже.
                    pendingId = employeeId;
                    openCodeModal(RESEND_SECONDS, CODE_TIMEOUT_HINT);
                    return;
                }

                await loadCaptcha();
                showAuthError(data.error || "Ошибка проверки", data.field || "captchaInput");
                return;
            }

            // Код успешно отправлен
            pendingId = employeeId;

            openCodeModal(RESEND_SECONDS);
        } catch (error) {
            console.error("Ошибка запроса кода:", error);
            showAuthError("Нет связи с сервером", "authInput");
        } finally {
            authBtn.textContent = AUTH_BUTTON_TEXT;
            updateAuthBtn();
        }
    }

    /* ==================== 5. ШАГ 2: КОД ИЗ ПИСЬМА ==================== */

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

    function openCodeModal(resendSeconds = RESEND_SECONDS, hintText = CODE_HINT) {
        const authOverlay = document.getElementById("authOverlay");
        const codeOverlay = document.getElementById("codeOverlay");
        const hintEl = document.getElementById("codeHint");

        if (hintEl) hintEl.textContent = hintText;

        getCodeCells().forEach(c => { c.value = ""; });
        clearCodeError();
        updateCodeBtn();

        if (authOverlay) authOverlay.classList.add("hidden");
        if (codeOverlay) codeOverlay.classList.remove("hidden");

        getCodeCells()[0]?.focus();
        startResendTimer(resendSeconds);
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

    function resendCode() {
        const btn = document.getElementById("resendBtn");
        if (btn?.disabled) return;

        const savedPendingId = pendingId;

        if (!savedPendingId) {
            openAuthModal();
            return;
        }

        pendingId = savedPendingId;

        document.getElementById("codeOverlay")?.classList.add("hidden");
        document.getElementById("authOverlay")?.classList.remove("hidden");

        const authInput = document.getElementById("authInput");

        if (authInput) {
            authInput.value = savedPendingId;
        }

        clearAuthError();
        hideCaptcha();
        showCaptcha();
        updateAuthBtn();
    }

    async function verifyCode() {
        const codeBtn = document.getElementById("codeBtn");
        const code = getEnteredCode();

        if (codeBtn?.disabled || code.length < CODE_LENGTH) return;

        codeBtn.disabled = true;
        clearCodeError();

        try {
            const { response, data } = await postJson(ENDPOINTS.verifyCode, {
                employeeId: pendingId,
                code
            });

            if (!response.ok) {
                showCodeError(data.error || "Неверный код");
                updateCodeBtn();
                return;
            }

            showEmployeeId(data.employeeId);

            pendingId = "";

            closeModal();
        } catch (error) {
            console.error("Ошибка проверки кода:", error);
            showCodeError("Нет связи с сервером");
            updateCodeBtn();
        }
    }

    /* ==================== 6. ПРОВЕРКА СЕРВЕРНОЙ СЕССИИ (HTTP-ONLY COOKIE) ==================== */

    async function syncServerSession() {
        try {
            const { response, data } = await getJson(ENDPOINTS.me);

            if (!response.ok) {
                updateAuthInterface(false);
                return;
            }

            if (data?.authorized && data.employeeId) {
                pendingId = "";

                showEmployeeId(data.employeeId);
                closeModal();
            } else {
                updateAuthInterface(false);
            }
        } catch {
            // Сервер недоступен — не показываем вход, пока сессия не подтверждена.
            updateAuthInterface(false);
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

                // Когда код введён полностью, убираем рамку и курсор с последней цифры.
                if (getEnteredCode().length >= CODE_LENGTH) {
                    cell.blur();
                }
            });

            cell.addEventListener("keydown", event => {
                if (event.key === "Backspace" && !cell.value && cells[i - 1]) {
                    cells[i - 1].focus();
                }
            });

            cell.addEventListener("paste", event => {
                event.preventDefault();

                const text = (event.clipboardData?.getData("text") || "")
                    .replace(/\D/g, "")
                    .slice(0, CODE_LENGTH);

                // Сначала очищаем все ячейки, чтобы старые цифры не остались в хвосте.
                cells.forEach(cell => { cell.value = ""; });

                [...text].forEach((digit, k) => {
                    if (cells[k]) cells[k].value = digit;
                });

                cells[Math.min(text.length, CODE_LENGTH - 1)]?.focus();
                clearCodeError();
                updateCodeBtn();

                if (getEnteredCode().length >= CODE_LENGTH) {
                    document.activeElement?.blur();
                }
            });
        });
    }

    /* ==================== 7. МЕНЮ: КАТЕГОРИИ И ЗАГРУЗКА ==================== */

    /* Счётчик корзины обновляет cart.js (updateCartBadge), здесь только реакция на изменение. */
    window.addEventListener("cart:updated", () => {
        if (!suppressMenuRender && allProducts.length && typeof applySearch === "function") {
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

    // Липкая шапка меню на мобильных: если строка «МЕНЮ / Войти по ID» переносится
    // на две строки (например, длинное имя сотрудника), кнопки и поиск сдвигаются ниже.
    function initStickyMenuOffsets() {
        const idRow = document.querySelector(".id-mobile");
        const buttonsRow = document.querySelector(".menu-user-buttons");
        if (!idRow || !buttonsRow) return;

        const update = () => {
            const root = document.documentElement.style;
            root.setProperty("--menu-sticky-top-buttons", `${idRow.offsetHeight}px`);
            root.setProperty(
                "--menu-sticky-top-search",
                `${idRow.offsetHeight + buttonsRow.offsetHeight}px`
            );
        };

        if (typeof ResizeObserver === "function") {
            const observer = new ResizeObserver(update);
            observer.observe(idRow);
            observer.observe(buttonsRow);
        } else {
            window.addEventListener("resize", update);
        }

        window.addEventListener("orientationchange", update);
        update();
    }

    function renderMenuSkeletons(count = 8) {
        const cardsGrid = document.querySelector(".cards-grid");
        if (!cardsGrid) return;

        cardsGrid.innerHTML = "";

        for (let i = 0; i < count; i++) {
            const card = document.createElement("div");
            card.className = "card card-skeleton";
            card.setAttribute("aria-hidden", "true");

            const imageBox = document.createElement("div");
            imageBox.className = "card-image skeleton-box";

            const content = document.createElement("div");
            content.className = "card-content";

            const titleLine = document.createElement("div");
            titleLine.className = "skeleton-line skeleton-title";

            const priceLine = document.createElement("div");
            priceLine.className = "skeleton-line skeleton-price";

            const btnBox = document.createElement("div");
            btnBox.className = "skeleton-line skeleton-btn";

            const footer = document.createElement("div");
            footer.className = "card-footer";

            footer.append(priceLine, btnBox);
            content.append(titleLine, footer);
            card.append(imageBox, content);
            cardsGrid.appendChild(card);
        }
    }

    async function loadMenu() {
        const cardsGrid = document.querySelector(".cards-grid");

        if (!cardsGrid) return;

        renderMenuSkeletons(8);

        try {
            const { response, data: products } = await getJson(ENDPOINTS.menu);

            if (!response.ok) {
                throw new Error(`HTTP ${response.status}`);
            }

            if (!Array.isArray(products)) {
                throw new Error("Некорректный формат ответа API");
            }

            allProducts = products;
            window.allProducts = allProducts;

            if (typeof applySearch === "function") {
                applySearch();
            } else {
                renderMenu(getFilteredByCategory(products));
            }
        } catch (error) {
            console.error("Ошибка загрузки меню:", error);

            const message = document.createElement("p");
            message.textContent = "Не удалось загрузить меню.";
            cardsGrid.replaceChildren(message);
        }
    }

    /* ==================== 8. КАРТОЧКИ ТОВАРОВ ==================== */

    function createProductImage(product) {
        const imageContainer = document.createElement("div");
        imageContainer.className = "card-image";

        const hasImage = typeof product.image === "string" && product.image.trim() !== "";
        const code = String(product.code ?? "").trim();

        if (!hasImage || !code) {
            return imageContainer;
        }

        const img = document.createElement("img");
        img.src = `${ENDPOINTS.image}?code=${encodeURIComponent(code)}`;
        img.alt = product.name ?? "Товар";
        img.decoding = "async";
        img.addEventListener("error", () => img.remove(), { once: true });

        imageContainer.appendChild(img);

        return imageContainer;
    }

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
            button.textContent = "+ В корзину";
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

        const value = document.createElement("input");
        value.type = "text";
        value.className = "card-counter-value";
        value.value = String(qty);
        value.inputMode = "numeric";
        value.autocomplete = "off";
        value.spellcheck = false;
        value.setAttribute("aria-label", "Количество товара");
        value.title = "Введите количество от 1 до 99";

        const plus = document.createElement("button");
        plus.type = "button";
        plus.className = "card-counter-btn";
        plus.textContent = "+";
        plus.dataset.action = "plus";
        plus.dataset.code = code;
        plus.setAttribute("aria-label", "Увеличить количество");

        let currentQty = qty;

        const applyQty = nextQty => {
            const clamped = Math.min(Math.max(nextQty, 1), MAX_QTY);

            if (clamped === currentQty) return;

            currentQty = clamped;
            plus.disabled = clamped >= MAX_QTY;

            suppressMenuRender = true;
            try {
                setQty(code, clamped);
            } finally {
                suppressMenuRender = false;
            }
        };

        const commitQty = () => {
            if (!value.isConnected) return;

            const digits = value.value.replace(/\D/g, "");
            const nextQty = Number(digits);

            if (!digits || !Number.isFinite(nextQty) || nextQty < 1) {
                value.value = String(currentQty);
                return;
            }

            const clamped = Math.min(nextQty, MAX_QTY);
            value.value = String(clamped);
            applyQty(clamped);
        };

        value.addEventListener("focus", () => value.select());

        value.addEventListener("input", () => {
            let digits = value.value.replace(/\D/g, "");

            if (digits.length > 2) {
                digits = String(Math.min(Number(digits), MAX_QTY));
            }

            if (value.value !== digits) {
                value.value = digits;
            }

            const nextQty = Number(digits);

            if (digits && Number.isFinite(nextQty) && nextQty >= 1) {
                applyQty(nextQty);
            }
        });

        value.addEventListener("keydown", event => {
            if (event.key === "Enter") {
                event.preventDefault();
                commitQty();
                value.select();
            } else if (event.key === "Escape") {
                value.value = String(currentQty);
                value.blur();
            }
        });

        value.addEventListener("blur", commitQty);

        if (qty >= MAX_QTY) {
            plus.disabled = true;
        }

        counter.append(minus, value, plus);
        wrapper.appendChild(counter);

        return wrapper;
    }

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

    function renderMenu(products, emptyText = "Пока нет доступных товаров.") {
        const cardsGrid = document.querySelector(".cards-grid");

        if (!cardsGrid) return;

        cardsGrid.innerHTML = "";

        if (!products.length) {
            const message = document.createElement("p");
            message.textContent = emptyText;
            cardsGrid.appendChild(message);
            return;
        }

        products.forEach(product => {
            const card = document.createElement("div");
            card.className = "card";

            const imageContainer = createProductImage(product);

            const category = String(product.category ?? "").trim();

            if (category) {
                const categoryBadge = document.createElement("span");
                categoryBadge.className = "card-category";
                categoryBadge.textContent = category;
                card.append(categoryBadge);
            }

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

            const footer = document.createElement("div");
            footer.className = "card-footer";

            footer.append(price, controls);
            content.append(title, footer);
            card.append(imageContainer, content);

            cardsGrid.appendChild(card);
        });
    }

    /* ==================== 9. ИНИЦИАЛИЗАЦИЯ ==================== */

    document.addEventListener("DOMContentLoaded", () => {
        // Убираем данные, которые могла оставить старая версия сайта.
        try {
            sessionStorage.removeItem("npk_pending_auth");
        } catch {
            // sessionStorage может быть недоступен в приватном режиме.
        }

        const authForm = document.getElementById("authForm");
        const authInput = document.getElementById("authInput");
        const loginBtn = document.getElementById("loginBtn");
        const logoutBtn = document.getElementById("logoutBtn");
        const mobileLoginBtn = document.getElementById("mobileLoginBtn");
        const mobileLogoutBtn = document.getElementById("mobileLogoutBtn");
        const authOverlay = document.getElementById("authOverlay");
        const codeOverlay = document.getElementById("codeOverlay");
        const codeForm = document.getElementById("codeForm");
        const resendBtn = document.getElementById("resendBtn");
        const captchaInput = document.getElementById("captchaInput");
        const refreshCaptchaBtn = document.getElementById("refreshCaptchaBtn");

        updateAuthInterface(false);
        hideCaptcha();

        if (new URLSearchParams(window.location.search).get("login") === "1") {
            openAuthModal();
        }

        syncServerSession();

        loginBtn?.addEventListener("click", openAuthModal);
        mobileLoginBtn?.addEventListener("click", openAuthModal);

        logoutBtn?.addEventListener("click", logoutEmployee);
        mobileLogoutBtn?.addEventListener("click", logoutEmployee);

        authOverlay?.addEventListener("click", event => {
            if (event.target === authOverlay) {
                closeModal();
            }
        });

        codeOverlay?.addEventListener("click", event => {
            if (event.target === codeOverlay) {
                closeModal();
            }
        });

        document.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                closeModal();
            }
        });

        authForm?.addEventListener("submit", event => {
            event.preventDefault();
            requestCode();
        });

        authInput?.addEventListener("input", () => {
            clearAuthError();
            updateAuthBtn();
        });

        captchaInput?.addEventListener("input", () => {
            clearAuthError();
            updateAuthBtn();
        });

        refreshCaptchaBtn?.addEventListener("click", () => {
            clearAuthError();
            loadCaptcha();
        });

        initCodeBoxes();

        codeForm?.addEventListener("submit", event => {
            event.preventDefault();
            verifyCode();
        });

        resendBtn?.addEventListener("click", resendCode);

        if (authInput) {
            authInput.focus();
        }

        updateAuthBtn();
        loadCaptcha();

        initCategoryTabs();
        initStickyMenuOffsets();
        initProductControls();
        loadMenu();
    });
    window.getFilteredByCategory = getFilteredByCategory;
    window.renderMenu = renderMenu;
})();