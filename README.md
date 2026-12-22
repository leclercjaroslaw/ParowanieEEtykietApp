# Parowanie e-etykiet

## Wdrożenie

Umieść index.html, app.js, products-fallback.js, products.json, manifest.json i sw.js w jednym katalogu serwera WWW. Najpierw opublikuj products.json. Otwórz aplikację przez HTTPS i odśwież stronę. Plik test.cjs służy wyłącznie do lokalnych testów.

## Potwierdzenie parowania

Adres API i pola POST pozostają bez zmian. Przed wdrożeniem sprawdź format odpowiedzi serwera. Aplikacja wymaga HTTP 2xx i JSON z polem success o wartości logicznej true bez zgłoszonego błędu, np. `{"success":true}`. Przykład odmowy to `{"success":false,"message":"Nieznana etykieta"}`. Jeśli serwer używa innych pól, dostosuj warunek w metodzie pair w app.js. Backend nie jest częścią paczki.

Podczas wysyłania i przez 2 sekundy po sukcesie lub błędzie aplikacja ignoruje kolejne skany. Następnie automatycznie czyści formularz w obu trybach. Przed ponowieniem niepotwierdzonego parowania sprawdź stan powiązania w systemie. Brak potwierdzenia po 5 sekundach nie wyklucza zapisu na serwerze. Blokada działa w obrębie jednej otwartej strony.

## Produkty piekarni

Aktualizuj products.json na serwerze aplikacji. Lista jest pobierana przy uruchomieniu, co 15 minut działania strony i po odzyskaniu połączenia. Opcjonalnie zmień PRODUCTS_URL w app.js na adres zwracający tę samą strukturę. Połączenie z bazą produktów wymaga osobnego źródła danych po stronie serwera.

Każdy wpis musi mieć unikalny 13-cyfrowy ean jako tekst i niepustą nazwę name. Pole aliases to opcjonalna tablica dodatkowych nazw do wyszukiwania. Dla powtórzonych kodów zachowano pierwszą nazwę. Zweryfikuj zwłaszcza wspólny kod 2918727000000 dla sernika na zimno i sernika na zimno luz.

Błędna lub pusta lista zostaje odrzucona w całości. Aplikacja zachowuje ostatnią poprawną kopię w localStorage, jeśli przeglądarka na to pozwala. Przy pierwszym uruchomieniu dostępna jest startowa kopia 515 produktów z products-fallback.js. W trybie piekarni lista jest widoczna przed skanem. Do parowania nadal potrzebna jest etykieta.

## Testy

Uruchom w katalogu projektu `node test.cjs` (Node.js 20+). Testy symulują serwer i skany bez wysyłania żądań do sklepu. Oczekiwana liczba 515 produktów dotyczy dołączonego katalogu.
