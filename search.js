/**
 * Поиск по меню на главной странице.
 * Фильтрует товары по названию с учётом выбранной категории.
 * Порядок разделов:
 * 1. Настройки
 * 2. Поиск
 * 3. Инициализация
 */

/* ==================== 1. НАСТРОЙКИ ==================== */

const searchInput = document.getElementById("index-search");

/* ==================== 2. ПОИСК ==================== */

function applySearch() {
    if (typeof renderMenu !== "function") return;

    const products = Array.isArray(window.allProducts) ? window.allProducts : [];
    const baseList = typeof getFilteredByCategory === "function"
        ? getFilteredByCategory(products)
        : products;

    if (!searchInput) {
        renderMenu(baseList);
        return;
    }

    const query = normalizeText(searchInput.value);

    if (!query) {
        renderMenu(baseList);
        return;
    }

    const words = query.split(/\s+/);

    // Ищем по названию: каждое слово запроса должно встретиться в названии.
    const found = baseList.filter(product => {
        const name = normalizeText(product.name);
        return words.every(word => name.includes(word));
    });

    renderMenu(found, "Ничего не найдено");
}

// Задержка, чтобы не перерисовывать меню на каждое нажатие клавиши.
function debounce(fn, delay = 200) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), delay);
    };
}

/* ==================== 3. ИНИЦИАЛИЗАЦИЯ ==================== */

if (searchInput) {
    searchInput.addEventListener("input", debounce(applySearch, 200));
}
