// Konfiguracja (poza komponentem, ale dostępna dla pliku)
const CONFIG = {
    PRODUCTS_URL: './products.json',
    REFRESH_MS: 15 * 60 * 1000,
    PHP_URL: 'http://192.168.210.219/aplikacja_mobilna.php', 
    API_URL: 'https://192.168.210.219:8888/api'
};

// Rejestracja Service Workera
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(function(registration) {
        console.log('SW zarejestrowany:', registration.scope);
    }).catch(function(err) {
        console.log('Błąd SW:', err);
    });
}

// Oczekujemy na załadowanie Alpine, aby uniknąć błędów "undefined"
document.addEventListener('alpine:init', () => {
    
    Alpine.data('scannerApp', () => ({
        // Przekazujemy CONFIG do wnętrza komponentu
        CONFIG: CONFIG,
        
        darkMode: false,
        scanMode: 'pairing',
        showSettings: false,
        hasHardwareScanner: false,
        lastScannedCode: null,
        flashSuccess: false,
        
        // Zmienne do parowania
        scannedProduct: null,
        scannedEtiquette: null,
        pairingStatus: { msg: '', type: '' },
        
        // Dane piekarni
        bakeryProducts: globalThis.bakeryFallback || [],
        catalogMessage: '',
        refreshing: false,
        isProcessing: false,
        selectedBakeryProduct: '',
        bakerySearchQuery: '',
        
        // Zmienne techniczne
        scanner: null,
        lastProcessedCode: null,
        lastScannedTime: 0,
        installable: false,
        deferredPrompt: null,

        init() {
            // Sprawdzenie motywu
            const savedTheme = localStorage.getItem('theme');
            if (savedTheme) {
                this.darkMode = savedTheme === 'dark';
            } else {
                this.darkMode = window.matchMedia('(prefers-color-scheme: dark)').matches;
            }

            // Sprawdzenie czy urządzenie ma skaner sprzętowy
            this.hasHardwareScanner = localStorage.getItem('hasHardwareScanner') === '1';

            this.initializeScanner();
            this.initHardwareScanner();
            try {
                const saved = localStorage.getItem('bakeryCatalog.v1');
                if (saved) this.bakeryProducts = this.validateCatalog(JSON.parse(saved));
            } catch { /* Pobierz świeżą listę, jeśli zapis jest uszkodzony. */ }
            this.refreshCatalog();
            setInterval(() => this.refreshCatalog(), CONFIG.REFRESH_MS);
            window.addEventListener('online', () => this.refreshCatalog());

            // PWA Install Prompt
            window.addEventListener('beforeinstallprompt', (e) => {
                e.preventDefault();
                this.deferredPrompt = e;
                this.installable = true;
                console.log('PWA gotowe do instalacji');
            });
        },

        validateCatalog(rows) {
            if (!Array.isArray(rows) || !rows.length) throw Error('Pusta lista');
            const seen = new Set();
            for (const row of rows) {
                if (typeof row?.ean !== 'string' || !/^[0-9]{13}$/.test(row.ean) ||
                    seen.has(row.ean) || typeof row.name !== 'string' || !row.name.trim() ||
                    (row.aliases !== undefined && (!Array.isArray(row.aliases) ||
                        row.aliases.some(a => typeof a !== 'string')))) {
                    throw Error('Błędny produkt lub powtórzony EAN');
                }
                seen.add(row.ean);
            }
            return rows;
        },

        async refreshCatalog() {
            if (this.refreshing) return;
            this.refreshing = true;
            if (!this.bakeryProducts.length) this.catalogMessage = 'Pobieranie produktów…';
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 10000);
            try {
                const response = await fetch(CONFIG.PRODUCTS_URL, {
                    cache: 'no-store', signal: controller.signal
                });
                if (!response.ok) throw Error('HTTP ' + response.status);
                const rows = this.validateCatalog(await response.json());
                if (this.selectedBakeryProduct && !rows.some(p => p.ean === this.selectedBakeryProduct)) {
                    this.selectedBakeryProduct = '';
                }
                this.bakeryProducts = rows;
                this.catalogMessage = '';
                try { localStorage.setItem('bakeryCatalog.v1', JSON.stringify(rows)); }
                catch { /* Lista pozostaje w pamięci. */ }
            } catch (error) {
                console.warn('Katalog', error);
                const reason = error.message?.startsWith('HTTP ') ? ' (' + error.message + ')' : '';
                this.catalogMessage = this.bakeryProducts.length
                    ? 'Nie udało się pobrać products.json' + reason + '. Wyświetlam lokalną kopię listy.'
                    : 'Nie udało się pobrać produktów.';
            } finally {
                clearTimeout(timer);
                this.refreshing = false;
            }
        },

        toggleDarkMode() {
            this.darkMode = !this.darkMode;
            localStorage.setItem('theme', this.darkMode ? 'dark' : 'light');
        },

        triggerFeedback(success = true) {
            if (navigator.vibrate) {
                navigator.vibrate(success ? 200 : [100, 50, 100]);
            }
            if (success) {
                this.flashSuccess = true;
                setTimeout(() => this.flashSuccess = false, 500);
            }
        },

        handleScan(decodedText) {
            if (this.isProcessing) return;
            const now = Date.now();
            if (this.lastProcessedCode === decodedText && now - this.lastScannedTime < 2500) {
                return;
            }

            this.lastProcessedCode = decodedText;
            this.lastScannedTime = now;
            console.log(`[SCAN] ${decodedText} (${this.scanMode})`);

            if (this.scanMode === 'ean') {
                if (/^(\d{8}|\d{13})$/.test(decodedText)) {
                    this.lastScannedCode = decodedText;
                    this.triggerFeedback(true);
                }
            } 
            else if (this.scanMode === 'pairing') {
                if (/^[0-9]+$/.test(decodedText)) {
                    this.scannedProduct = decodedText;
                    this.triggerFeedback(true);
                } else if (/[a-zA-Z]/.test(decodedText)) {
                    this.scannedEtiquette = decodedText;
                    this.triggerFeedback(true);
                }
                
                if (this.scannedProduct && this.scannedEtiquette) {
                    this.pairProductAndEtiquette();
                }
            } 
            else if (this.scanMode === 'bakery') {
                if (/[a-zA-Z]/.test(decodedText)) {
                    this.scannedEtiquette = decodedText;
                    this.triggerFeedback(true);
                }
            }
        },

        initializeScanner() {
            // Guard: nie uruchamiaj kamery jeśli jest skaner sprzętowy lub skaner już działa
            if (this.hasHardwareScanner || this.scanner) return;

            // Uruchomienie skanera z małym opóźnieniem, żeby DOM był gotowy
            this.$nextTick(() => {
                const config = { 
                    fps: 10, 
                    qrbox: { width: 250, height: 250 }, 
                    aspectRatio: 1.0 
                };
                
                // Sprawdzamy czy element istnieje
                if (document.getElementById('reader')) {
                    this.scanner = new Html5QrcodeScanner('reader', config, false);
                    this.scanner.render(this.handleScan.bind(this), (err) => {});
                }
            });
        },

        handleModeChange() {
            this.resetPairing();
            this.lastScannedCode = null;
        },

        resetPairing() {
            if (this.isProcessing) return;
            this.scannedProduct = null;
            this.scannedEtiquette = null;
            this.selectedBakeryProduct = '';
            this.bakerySearchQuery = '';
            this.pairingStatus = { msg: '', type: '' };
        },

        normalizeSearchText(text) {
            return (text ?? '')
                .toString()
                .toLowerCase()
                .normalize('NFD')
                .replace(/\p{Diacritic}/gu, '')
                .trim();
        },

        get filteredBakeryProducts() {
            const q = this.normalizeSearchText(this.bakerySearchQuery);
            if (!q) return this.bakeryProducts;

            return this.bakeryProducts.filter(p => {
                const name = this.normalizeSearchText(p.name);
                const ean = this.normalizeSearchText(p.ean);
                return name.includes(q) || ean.includes(q) ||
                    (p.aliases || []).some(alias => this.normalizeSearchText(alias).includes(q));
            });
        },

        pairProductAndEtiquette() {
            return this.pair(this.scannedProduct, this.scannedEtiquette);
        },

        pairBakeryProduct() {
            if (!this.filteredBakeryProducts.some(p => p.ean === this.selectedBakeryProduct)) return;
            return this.pair(this.selectedBakeryProduct, this.scannedEtiquette);
        },

        async pair(productCode, etiquetteCode) {
            if (this.isProcessing || !productCode || !etiquetteCode) return;
            this.isProcessing = true;
            this.pairingStatus = { msg: 'Przetwarzanie…', type: '' };
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 5000);
            let failure = 'Brak potwierdzenia połączenia.';
            try {
                const formData = new FormData();
                formData.append('plu_kod', productCode);
                formData.append('api_mode', 'true');
                formData.append('nr_etykiety_elektronicznej', etiquetteCode);
                const response = await fetch(CONFIG.API_URL, {
                    method: 'POST', body: formData, signal: controller.signal
                });
                if (!response.ok) {
                    failure = 'HTTP ' + response.status;
                    throw Error(failure);
                }
                failure = 'Nieprawidłowa odpowiedź API.';
                const data = await response.json();
                if (data?.success !== true || data.error) {
                    if (typeof data?.message === 'string' && data.message.trim()) failure = data.message;
                    throw Error(failure);
                }
            } catch (error) {
                if (controller.signal.aborted) failure = 'Przekroczono czas oczekiwania.';
                this.pairingStatus = {
                    msg: failure + ' Sprawdź powiązanie przed ponowieniem.',
                    type: 'status-error'
                };
                this.finishPairing(false);
                return;
            } finally {
                clearTimeout(timer);
            }
            this.pairingStatus = { msg: 'OK! Sparowano.', type: 'status-success' };
            this.finishPairing(true);
        },

        finishPairing(success) {
            setTimeout(() => {
                this.isProcessing = false;
                this.resetPairing();
            }, 2000);
            this.triggerFeedback(success);
        },

        setHardwareScanner(enabled) {
            this.hasHardwareScanner = enabled;
            localStorage.setItem('hasHardwareScanner', enabled ? '1' : '0');

            if (enabled) {
                // wyłącz kamerę
                if (this.scanner) {
                    this.scanner.clear().catch(() => {});
                    this.scanner = null;
                }
            } else {
                this.initializeScanner();
            }
        },

        initHardwareScanner() {
            let buffer = '';
            let timer = null;

            document.addEventListener('keydown', (e) => {
                if (!this.hasHardwareScanner || this.isProcessing) {
                    buffer = '';
                    return;
                }

                // nie przechwytuj, gdy użytkownik pisze w polu (np. wyszukiwarka piekarni)
                const tag = e.target.tagName;
                if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

                if (e.key === 'Enter') {
                    if (buffer.length >= 3) this.handleScan(buffer.trim());
                    buffer = '';
                    return;
                }

                if (e.key.length === 1) {
                    buffer += e.key;
                    clearTimeout(timer);
                    timer = setTimeout(() => { buffer = ''; }, 300);
                }
            });
        },

        handleInstallClick() {
            this.installable = false;
            if (this.deferredPrompt) {
                this.deferredPrompt.prompt();
                this.deferredPrompt.userChoice.then((choiceResult) => {
                    console.log('Decyzja użytkownika:', choiceResult.outcome);
                    this.deferredPrompt = null;
                });
            }
        }
    }));
});
